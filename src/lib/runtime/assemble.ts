import { buildBridgeScript } from "@/lib/runtime/bridge";
import type { Issue, LineMap } from "@/lib/runtime/bridge-messages";
import { ENTRY_FILE } from "@/lib/runtime/contract";
import { classifyRef, lineOf, lineStarts, scanHtml, type HtmlTag } from "@/lib/runtime/html-scan";

/**
 * Turns a project's files into one self-contained HTML document for the
 * sandboxed preview iframe (SPEC §8.3). Pure function.
 */

export type AssembleOptions = {
  projectId: string;
  versionId: string;
  /** The app's persisted localStorage data, handed to the storage shim. */
  initialStore: Readonly<Record<string, string>>;
};

export type AssembleResult = {
  html: string;
  /** Which source file each line of `html` comes from; see `mapLine`. */
  lineMap: LineMap;
  warnings: Issue[];
};

/** A slice of the output; `origin` says where in the sources it came from. */
type Piece = { text: string; origin?: { file: string; offset: number } };

/** Replaces `index.slice(start, end)` with `pieces` (an insertion if start === end). */
type Edit = { start: number; end: number; pieces: Piece[] };

const normalizeNewlines = (text: string) => text.replace(/\r\n?/g, "\n");

const escapeAttr = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** `-->` inside a comment would end it early. */
const comment = (text: string) => `<!-- [atoms] ${text.replace(/--/g, "- -").replace(/>/g, "&gt;")} -->`;

/**
 * Makes JS safe to inline in a `<script>` element. `</script` would close the
 * element. `<!--` followed by `<script` (think HTML template strings) puts the
 * HTML tokenizer in a state where the real closing tag is ignored and the rest
 * of the page is swallowed. Both rewrites are no-ops for the JS itself inside
 * strings, template literals, regular expressions and comments.
 */
const escapeInlineScript = (code: string) =>
  code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "\\x3C!--");

const escapeInlineStyle = (css: string) => css.replace(/<\/(style)/gi, "<\\/$1");

// U+2028 / U+2029 are line terminators in older JS engines; written with
// escapes here so that this file never contains the raw characters.
const LINE_SEPARATOR = new RegExp("\\u2028", "g");
const PARAGRAPH_SEPARATOR = new RegExp("\\u2029", "g");

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg).replace(/'/g, "%27")}`;
}

/** The `<script>` elements injected before anything else in the document. */
function bootScripts(options: AssembleOptions): string {
  const json = JSON.stringify({
    projectId: options.projectId,
    versionId: options.versionId,
    initialStore: options.initialStore,
  });
  // The JSON travels as a JS string literal. Escaping "<", ">" and "&" keeps
  // stored data such as "</script>" from ending the element; JSON.parse (rather
  // than an object literal) keeps keys such as "__proto__" as plain data.
  const literal = JSON.stringify(json)
    .replace(/</g, "\\u003C")
    .replace(/>/g, "\\u003E")
    .replace(/&/g, "\\u0026")
    .replace(LINE_SEPARATOR, "\\u2028")
    .replace(PARAGRAPH_SEPARATOR, "\\u2029");
  return `<script>window.__ATOMS__=JSON.parse(${literal})</script>\n<script>\n${buildBridgeScript()}\n</script>\n`;
}

function missingEntryPage(options: AssembleOptions): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
${bootScripts(options)}<meta charset="utf-8">
<title>无法预览</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #fafafa; color: #404040; }
  main { max-width: 22rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.125rem; margin: 0 0 0.5rem; }
  p { font-size: 0.875rem; line-height: 1.6; margin: 0; color: #737373; }
  code { font-family: ui-monospace, monospace; }
</style>
</head>
<body>
<main>
  <h1>无法预览</h1>
  <p>这个版本缺少入口文件 <code>${ENTRY_FILE}</code>，所以没有可以显示的页面。</p>
</main>
</body>
</html>
`;
}

/** Where the boot scripts go: first thing in `<head>`, with fallbacks. */
function bootOffset(tags: readonly HtmlTag[]): number {
  const open = (name: string) => tags.find((tag) => tag.name === name && !tag.closing);
  return (open("head") ?? open("html") ?? open("!doctype"))?.end ?? 0;
}

/** Where deferred scripts go: the end of `<body>`, with fallbacks. */
function deferredOffset(tags: readonly HtmlTag[], length: number): number {
  const close = (name: string) => tags.findLast((tag) => tag.name === name && tag.closing);
  return (close("body") ?? close("html"))?.start ?? length;
}

export function assemble(
  files: Readonly<Record<string, string>>,
  options: AssembleOptions,
): AssembleResult {
  if (!Object.prototype.hasOwnProperty.call(files, ENTRY_FILE)) {
    return {
      html: missingEntryPage(options),
      lineMap: [],
      warnings: [{ kind: "contract", message: `缺少入口文件 ${ENTRY_FILE}` }],
    };
  }

  const index = normalizeNewlines(files[ENTRY_FILE]);
  const indexLines = lineStarts(index);
  const tags = scanHtml(index);
  const warnings: Issue[] = [];
  const edits: Edit[] = [];
  const deferred: Piece[] = [];

  const warn = (tag: HtmlTag, message: string) => {
    warnings.push({
      kind: "contract",
      message,
      file: ENTRY_FILE,
      line: lineOf(indexLines, tag.start),
    });
  };
  const source = (path: string) => normalizeNewlines(files[path]);
  const replace = (tag: HtmlTag, pieces: Piece[]) => {
    edits.push({ start: tag.start, end: tag.elementEnd ?? tag.end, pieces });
  };
  const blocked = (tag: HtmlTag, url: string) => {
    replace(tag, [{ text: comment(`已拦截外部资源 ${url}`) }]);
    warn(tag, `已拦截外部资源：${url}`);
  };
  const missing = (tag: HtmlTag, path: string) => {
    replace(tag, [{ text: comment(`引用的文件不存在 ${path}`) }]);
    warn(tag, `引用的文件不存在：${path}`);
  };

  edits.push({ start: bootOffset(tags), end: bootOffset(tags), pieces: [{ text: bootScripts(options) }] });

  for (const tag of tags) {
    if (tag.closing) continue;

    if (tag.name === "base") {
      // <base> would send "#/route" links and "/vendor/…" paths elsewhere.
      replace(tag, [{ text: comment("已移除 base 标签") }]);
      warn(tag, "已移除 <base> 标签：它会让页面内链接和 /vendor 路径解析到别处");
      continue;
    }

    if (tag.name === "link") {
      const href = tag.attrs.get("href");
      if (href === undefined) continue;
      const target = classifyRef(href, files);
      const rel = (tag.attrs.get("rel") ?? "").toLowerCase().split(/\s+/);
      if (target.kind === "external" || target.kind === "vendor") {
        blocked(tag, href.trim());
      } else if (target.kind === "missing") {
        missing(tag, target.path);
      } else if (target.kind === "local") {
        if (rel.includes("stylesheet")) {
          const media = tag.attrs.get("media");
          const mediaAttr = media ? ` media="${escapeAttr(media)}"` : "";
          replace(tag, [
            { text: `<style data-file="${escapeAttr(target.path)}"${mediaAttr}>\n` },
            { text: escapeInlineStyle(source(target.path)), origin: { file: target.path, offset: 0 } },
            { text: "\n</style>" },
          ]);
        } else {
          // Icons, manifests and the like cannot be fetched from a srcdoc
          // document and are not needed inside the preview.
          replace(tag, [{ text: comment(`已忽略 ${target.path}`) }]);
        }
      }
      continue;
    }

    if (tag.name === "script") {
      const src = tag.attrs.get("src");
      if (src === undefined) continue;
      const target = classifyRef(src, files);
      const late = tag.attrs.has("defer") || tag.attrs.has("async");
      if (target.kind === "external") {
        blocked(tag, src.trim());
      } else if (target.kind === "missing") {
        missing(tag, target.path);
      } else if (target.kind === "vendor") {
        // Libraries must run in document order, before the inlined app
        // scripts that use them, so `defer` / `async` are dropped.
        if (late || src !== target.url) {
          replace(tag, [{ text: `<script src="${target.url}"></script>` }]);
        }
      } else if (target.kind === "local") {
        const isModule = (tag.attrs.get("type") ?? "").trim().toLowerCase() === "module";
        const pieces: Piece[] = [
          {
            text: `<script data-file="${escapeAttr(target.path)}"${isModule ? ' type="module"' : ""}>\n`,
          },
          { text: escapeInlineScript(source(target.path)), origin: { file: target.path, offset: 0 } },
          { text: "\n</script>" },
        ];
        if (late || isModule) {
          // An inline script cannot be deferred. Running it at the end of
          // <body>, in order, is what `defer` would have done.
          replace(tag, []);
          deferred.push(...pieces, { text: "\n" });
        } else {
          replace(tag, pieces);
        }
      }
      continue;
    }

    if (tag.name === "img") {
      const src = tag.attrs.get("src");
      const range = tag.ranges.get("src");
      if (src === undefined || !range) continue;
      const target = classifyRef(src, files);
      if (target.kind === "local" && target.path.toLowerCase().endsWith(".svg")) {
        // A relative URL in a srcdoc document resolves against the host page.
        edits.push({ start: range.start, end: range.end, pieces: [{ text: svgDataUri(source(target.path)) }] });
      }
    }
  }

  if (deferred.length > 0) {
    const offset = deferredOffset(tags, index.length);
    edits.push({ start: offset, end: offset, pieces: deferred });
  }

  // Stable sort: the boot scripts were pushed first, so they stay ahead of any
  // edit that starts at the same offset.
  edits.sort((a, b) => a.start - b.start);

  const pieces: Piece[] = [];
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start > cursor) {
      pieces.push({
        text: index.slice(cursor, edit.start),
        origin: { file: ENTRY_FILE, offset: cursor },
      });
    }
    pieces.push(...edit.pieces);
    cursor = Math.max(cursor, edit.end);
  }
  if (cursor < index.length) {
    pieces.push({ text: index.slice(cursor), origin: { file: ENTRY_FILE, offset: cursor } });
  }

  // Walk the pieces, counting lines, to learn which source line every output
  // line holds. Inlined files always start and end on their own lines.
  const lineMap: LineMap = [];
  let line = 1;
  let covered = 0;
  for (const piece of pieces) {
    const newlines = piece.text.split("\n").length - 1;
    if (piece.origin && piece.text !== "") {
      const sourceLine =
        piece.origin.file === ENTRY_FILE ? lineOf(indexLines, piece.origin.offset) : 1;
      // A piece owns the lines it puts at least one character on: not its
      // first line if it starts with a newline, nor its last if it ends with
      // one. A line already owned by an earlier piece keeps that owner.
      const first = line + (piece.text.startsWith("\n") ? 1 : 0);
      const start = Math.max(first, covered + 1);
      const end = line + newlines - (piece.text.endsWith("\n") ? 1 : 0);
      if (start <= end) {
        const sourceStart = sourceLine + (start - line);
        const last = lineMap.at(-1);
        if (
          last &&
          last.file === piece.origin.file &&
          last.end + 1 === start &&
          last.sourceStart + (last.end - last.start) + 1 === sourceStart
        ) {
          last.end = end;
        } else {
          lineMap.push({ start, end, file: piece.origin.file, sourceStart });
        }
        covered = end;
      }
    }
    line += newlines;
  }

  return { html: pieces.map((piece) => piece.text).join(""), lineMap, warnings };
}
