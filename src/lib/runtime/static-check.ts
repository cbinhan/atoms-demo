import { parse } from "acorn";

import type { Issue } from "@/lib/runtime/bridge-messages";
import { ENTRY_FILE } from "@/lib/runtime/contract";
import { classifyRef, lineOf, lineStarts, scanHtml } from "@/lib/runtime/html-scan";

/**
 * Static self-check of a generated project (SPEC §8.5). Runs without a
 * browser, so the orchestrator can feed the errors back to Alex.
 */

export type CheckResult = {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
};

/** Elements whose `src` makes the browser fetch something. */
const SRC_ELEMENTS = new Set(["img", "iframe", "video", "audio", "source", "embed", "track"]);

/** `type` values of `<script>` blocks that hold classic JavaScript. */
const CLASSIC_SCRIPT_TYPES = new Set([
  "",
  "text/javascript",
  "application/javascript",
  "text/ecmascript",
  "application/ecmascript",
]);

const EXTERNAL_URL = String.raw`(?:https?:)?//[^\s"')]+`;
const CSS_IMPORT = /@import\b[^;]*/gi;
const CSS_EXTERNAL_URL = new RegExp(String.raw`url\(\s*["']?(${EXTERNAL_URL})`, "gi");

type AcornSyntaxError = SyntaxError & { loc?: { line: number; column: number } };

function isAcornError(error: unknown): error is AcornSyntaxError {
  return error instanceof SyntaxError;
}

/**
 * Parses classic-script JavaScript. `lineOffset` shifts reported lines, for
 * scripts that sit inside an HTML file.
 */
function checkScript(code: string, file: string, lineOffset: number, errors: Issue[]): void {
  let dynamicImport: { line: number; column: number } | undefined;
  try {
    parse(code, {
      ecmaVersion: "latest",
      sourceType: "script",
      locations: true,
      onToken(token) {
        if (!dynamicImport && token.type.keyword === "import" && token.loc) {
          dynamicImport = token.loc.start;
        }
      },
    });
  } catch (error) {
    if (!isAcornError(error)) throw error;
    const line = error.loc ? error.loc.line + lineOffset : undefined;
    const col = error.loc ? error.loc.column + 1 : undefined;
    const detail = error.message.replace(/\s*\(\d+:\d+\)$/, "");
    const isModuleSyntax = /'import' and 'export' may appear only with/.test(detail);
    errors.push({
      kind: isModuleSyntax ? "contract" : "syntax",
      message: isModuleSyntax
        ? "不支持 ES Module：请去掉 import / export，改用全局变量共享代码"
        : `语法错误：${detail}`,
      file,
      ...(line === undefined ? {} : { line }),
      ...(col === undefined ? {} : { col }),
    });
    return;
  }
  if (dynamicImport) {
    errors.push({
      kind: "contract",
      message: "不支持 import()：请改用 <script src> 引入脚本",
      file,
      line: dynamicImport.line + lineOffset,
      col: dynamicImport.column + 1,
    });
  }
}

function checkCss(css: string, file: string, lineOffset: number, errors: Issue[]): void {
  const starts = lineStarts(css);
  for (const match of css.matchAll(CSS_IMPORT)) {
    errors.push({
      kind: "contract",
      message: "不支持 @import：样式文件请在 index.html 里用 <link> 引入，且不能引用外部资源",
      file,
      line: lineOf(starts, match.index) + lineOffset,
    });
  }
  for (const match of css.matchAll(CSS_EXTERNAL_URL)) {
    errors.push({
      kind: "contract",
      message: `不能引用外部资源：${match[1]}`,
      file,
      line: lineOf(starts, match.index) + lineOffset,
    });
  }
}

export function staticCheck(files: Readonly<Record<string, string>>): CheckResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const referenced = new Set<string>();
  const hasEntry = Object.prototype.hasOwnProperty.call(files, ENTRY_FILE);

  if (!hasEntry) {
    errors.push({ kind: "contract", message: `缺少入口文件 ${ENTRY_FILE}` });
  } else {
    const index = files[ENTRY_FILE];
    const starts = lineStarts(index);

    for (const tag of scanHtml(index)) {
      if (tag.closing) continue;
      const line = lineOf(starts, tag.start);
      const at = { file: ENTRY_FILE, line };

      /** Checks one resource reference; returns the local path it resolves to. */
      const checkRef = (value: string | undefined): string | undefined => {
        if (value === undefined) return undefined;
        const target = classifyRef(value, files);
        if (target.kind === "external") {
          errors.push({ kind: "contract", message: `不能引用外部资源：${target.url}`, ...at });
        } else if (target.kind === "missing") {
          errors.push({ kind: "reference", message: `引用的文件不存在：${target.path}`, ...at });
        } else if (target.kind === "local") {
          referenced.add(target.path);
          return target.path;
        }
        return undefined;
      };

      if (tag.name === "base") {
        errors.push({ kind: "contract", message: "不要使用 <base> 标签", ...at });
      } else if (tag.name === "script") {
        const type = (tag.attrs.get("type") ?? "").trim().toLowerCase();
        if (type === "module") {
          errors.push({
            kind: "contract",
            message: '不支持 type="module"：请使用普通的 <script src>',
            ...at,
          });
        }
        if (tag.attrs.has("src")) {
          checkRef(tag.attrs.get("src"));
        } else if (CLASSIC_SCRIPT_TYPES.has(type) && tag.contentStart !== undefined) {
          const code = index.slice(tag.contentStart, tag.contentEnd);
          checkScript(code, ENTRY_FILE, lineOf(starts, tag.contentStart) - 1, errors);
        }
      } else if (tag.name === "link") {
        const target = classifyRef(tag.attrs.get("href") ?? "", files);
        if (target.kind === "vendor") {
          // The whitelist only holds scripts; a <link> to one is a mistake.
          errors.push({ kind: "contract", message: `不能用 <link> 引入 ${target.url}`, ...at });
        } else {
          checkRef(tag.attrs.get("href"));
        }
      } else if (tag.name === "style" && tag.contentStart !== undefined) {
        const css = index.slice(tag.contentStart, tag.contentEnd);
        checkCss(css, ENTRY_FILE, lineOf(starts, tag.contentStart) - 1, errors);
      } else if (SRC_ELEMENTS.has(tag.name)) {
        checkRef(tag.attrs.get("src"));
      } else if (tag.name === "object") {
        checkRef(tag.attrs.get("data"));
      }
    }
  }

  for (const [path, content] of Object.entries(files)) {
    const lower = path.toLowerCase();
    if (lower.endsWith(".js")) checkScript(content, path, 0, errors);
    else if (lower.endsWith(".css")) checkCss(content, path, 0, errors);

    if (hasEntry && (lower.endsWith(".js") || lower.endsWith(".css")) && !referenced.has(path)) {
      warnings.push({
        kind: "reference",
        message: `${path} 没有被 ${ENTRY_FILE} 引用，不会生效`,
        file: path,
      });
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}
