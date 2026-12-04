import { VENDOR_WHITELIST } from "@/lib/runtime/contract";

/**
 * A small, dependency-free HTML tag scanner shared by `assemble` and
 * `staticCheck`. It is not an HTML parser: it only locates tags and their
 * attributes precisely enough to rewrite resource references, while skipping
 * comments and the raw text inside `<script>` / `<style>`.
 */

export type HtmlTag = {
  /** Lower-case tag name; the doctype is reported as "!doctype". */
  name: string;
  /** True for a closing tag such as `</body>`. */
  closing: boolean;
  /** Attribute values by lower-case name ("" for valueless attributes). */
  attrs: Map<string, string>;
  /** Offsets of each attribute's raw value (without quotes) in the source. */
  ranges: Map<string, { start: number; end: number }>;
  /** `html.slice(start, end)` is the tag itself, e.g. `<script src="a.js">`. */
  start: number;
  end: number;
  /** Raw-text elements only: where the content starts and ends. */
  contentStart?: number;
  contentEnd?: number;
  /** Raw-text elements only: offset just past the closing tag. */
  elementEnd?: number;
};

const RAW_TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title"]);
const WHITESPACE = /\s/;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function decodeEntities(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}

export function scanHtml(html: string): HtmlTag[] {
  const tags: HtmlTag[] = [];
  const n = html.length;
  let i = 0;

  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;

    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4);
      i = close === -1 ? n : close + 3;
      continue;
    }

    const next = html[lt + 1];
    if (next === "!" || next === "?") {
      const close = html.indexOf(">", lt);
      const end = close === -1 ? n : close + 1;
      if (/^<!doctype/i.test(html.slice(lt, lt + 9))) {
        tags.push({
          name: "!doctype",
          closing: false,
          attrs: new Map(),
          ranges: new Map(),
          start: lt,
          end,
        });
      }
      i = end;
      continue;
    }

    const closing = next === "/";
    const nameStart = lt + (closing ? 2 : 1);
    const nameMatch = /^[a-zA-Z][a-zA-Z0-9:-]*/.exec(html.slice(nameStart, nameStart + 64));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const name = nameMatch[0].toLowerCase();
    const attrs = new Map<string, string>();
    const ranges = new Map<string, { start: number; end: number }>();

    let j = nameStart + nameMatch[0].length;
    for (;;) {
      while (j < n && (WHITESPACE.test(html[j]) || html[j] === "/")) j++;
      if (j >= n) break;
      if (html[j] === ">") {
        j++;
        break;
      }

      const attrStart = j;
      while (j < n && !WHITESPACE.test(html[j]) && html[j] !== "=" && html[j] !== ">") {
        // A "/" ends the name only when it closes the tag ("/>").
        if (html[j] === "/" && html[j + 1] === ">") break;
        j++;
      }
      const attrName = html.slice(attrStart, j).toLowerCase();

      let k = j;
      while (k < n && WHITESPACE.test(html[k])) k++;
      let value = "";
      let range: { start: number; end: number } | undefined;
      if (html[k] === "=") {
        k++;
        while (k < n && WHITESPACE.test(html[k])) k++;
        const quote = html[k];
        if (quote === '"' || quote === "'") {
          const close = html.indexOf(quote, k + 1);
          const valueEnd = close === -1 ? n : close;
          range = { start: k + 1, end: valueEnd };
          j = close === -1 ? n : close + 1;
        } else {
          let valueEnd = k;
          while (valueEnd < n && !WHITESPACE.test(html[valueEnd]) && html[valueEnd] !== ">") {
            valueEnd++;
          }
          range = { start: k, end: valueEnd };
          j = valueEnd;
        }
        value = decodeEntities(html.slice(range.start, range.end));
      }

      // As in browsers, the first occurrence of an attribute wins.
      if (attrName && !attrs.has(attrName)) {
        attrs.set(attrName, value);
        if (range) ranges.set(attrName, range);
      }
    }

    const tag: HtmlTag = { name, closing, attrs, ranges, start: lt, end: j };
    if (!closing && RAW_TEXT_ELEMENTS.has(name)) {
      const closeTag = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      closeTag.lastIndex = j;
      const close = closeTag.exec(html);
      tag.contentStart = j;
      if (close) {
        const gt = html.indexOf(">", close.index);
        tag.contentEnd = close.index;
        tag.elementEnd = gt === -1 ? n : gt + 1;
      } else {
        tag.contentEnd = n;
        tag.elementEnd = n;
      }
      i = tag.elementEnd;
    } else {
      i = j;
    }
    tags.push(tag);
  }

  return tags;
}

/** Offsets at which each line of `text` starts. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

/** 1-based line containing `offset`, given `lineStarts(text)`. */
export function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

// ---------------------------------------------------------------------------
// Resource references
// ---------------------------------------------------------------------------

export type RefTarget =
  /** A project file that exists. */
  | { kind: "local"; path: string }
  /** Looks like a project file, but there is no such file. */
  | { kind: "missing"; path: string }
  /** A whitelisted library; `url` is its canonical root path. */
  | { kind: "vendor"; url: string }
  /** Anything that would be fetched from elsewhere. */
  | { kind: "external"; url: string }
  /** Nothing to fetch: empty, `#fragment`, `data:`, `blob:`, … */
  | { kind: "none" };

/**
 * Classifies the target of a `src` / `href` found in `index.html`, which sits
 * at the project root.
 */
export function classifyRef(value: string, files: Readonly<Record<string, string>>): RefTarget {
  const raw = value.trim();
  if (raw === "" || raw.startsWith("#")) return { kind: "none" };
  if (/^(?:data|blob|about|javascript|mailto|tel):/i.test(raw)) return { kind: "none" };
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//")) {
    return { kind: "external", url: raw };
  }

  const clean = raw.split(/[?#]/)[0];
  let path = clean;
  while (path.startsWith("./")) path = path.slice(2);
  const hasFile = (candidate: string) => Object.prototype.hasOwnProperty.call(files, candidate);

  if (clean.startsWith("/")) {
    if (VENDOR_WHITELIST.includes(clean)) return { kind: "vendor", url: clean };
    // "/js/app.js" for a file that exists is a harmless slip; anything else on
    // the host origin is off limits.
    const rooted = clean.slice(1);
    return hasFile(rooted) ? { kind: "local", path: rooted } : { kind: "external", url: raw };
  }

  if (hasFile(path)) return { kind: "local", path };
  // "vendor/tailwind.js" would resolve against the page URL; fix it up.
  if (VENDOR_WHITELIST.includes(`/${path}`)) return { kind: "vendor", url: `/${path}` };
  return { kind: "missing", path };
}
