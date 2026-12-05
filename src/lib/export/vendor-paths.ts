import { VENDOR_WHITELIST } from "@/lib/runtime/contract";
import { scanHtml } from "@/lib/runtime/html-scan";

/**
 * Rewrites the references of an exported HTML file so the app runs from
 * file:// (SPEC §9). Pure, and shared with nothing server-only.
 *
 * Only `src` / `href` attribute values change; text in scripts, styles,
 * comments and the page itself stays as it is.
 * - A whitelisted library (`/vendor/x.js`, `vendor/x.js`, `./vendor/x.js`,
 *   with any `?v=1` or `#…` dropped) becomes a path relative to the file:
 *   `vendor/x.js` at the root, `../vendor/x.js` one folder down.
 * - A root path to a file of the app (`/js/app.js`), which the preview
 *   accepts, becomes relative too: from file:// it would point at the root
 *   of the disk. Its `?…` / `#…` suffix is kept.
 */

export type RewriteResult = {
  html: string;
  /** Root paths of the libraries the file uses, in whitelist order. */
  vendor: string[];
};

const ATTRIBUTES = ["src", "href"] as const;

/** `a/b.html` → ["a"]; `index.html` → []. */
const folderOf = (filePath: string) => filePath.split("/").slice(0, -1);

/**
 * Resolves `path` against `folder` into root-relative segments; null if it
 * climbs above the root or is not a file ("a/", "a//b").
 */
function resolveSegments(folder: readonly string[], path: string): string[] | null {
  const absolute = path.startsWith("/");
  const segments = absolute ? [] : [...folder];
  for (const part of (absolute ? path.slice(1) : path).split("/")) {
    if (part === "") return null;
    if (part === ".") continue;
    if (part === "..") {
      if (segments.length === 0) return null;
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return segments;
}

/** The path from `folder` to the root-relative `target`, e.g. "../vendor/x.js". */
function relativePath(folder: readonly string[], target: readonly string[]): string {
  let common = 0;
  while (common < folder.length && common < target.length - 1 && folder[common] === target[common]) common++;
  return [...folder.slice(common).map(() => ".."), ...target.slice(common)].join("/");
}

type Rewrite = { start: number; end: number; value: string };

/** Attribute values are read decoded; written back, they are encoded again. */
const encodeAttribute = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function rewriteHtmlRefs(
  html: string,
  filePath: string,
  files: Readonly<Record<string, string>>,
): RewriteResult {
  const folder = folderOf(filePath);
  const used = new Set<string>();
  const rewrites: Rewrite[] = [];

  for (const tag of scanHtml(html)) {
    if (tag.closing) continue;
    for (const name of ATTRIBUTES) {
      const value = tag.attrs.get(name);
      const range = tag.ranges.get(name);
      if (value === undefined || !range) continue;

      const raw = value.trim();
      // External, or nothing to fetch: data:, blob:, #fragment, "".
      if (raw === "" || raw.startsWith("#") || raw.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(raw)) {
        continue;
      }
      const cut = raw.search(/[?#]/);
      const path = cut === -1 ? raw : raw.slice(0, cut);
      const suffix = cut === -1 ? "" : raw.slice(cut);
      const segments = resolveSegments(folder, path);
      if (!segments || segments.length === 0) continue;
      const rooted = `/${segments.join("/")}`;

      if (VENDOR_WHITELIST.includes(rooted)) {
        used.add(rooted);
        rewrites.push({ ...range, value: relativePath(folder, segments) });
      } else if (path.startsWith("/") && Object.prototype.hasOwnProperty.call(files, rooted.slice(1))) {
        rewrites.push({ ...range, value: relativePath(folder, segments) + suffix });
      }
    }
  }

  // From the end, so earlier offsets stay valid.
  let rewritten = html;
  for (const { start, end, value } of rewrites.sort((a, b) => b.start - a.start)) {
    rewritten = rewritten.slice(0, start) + encodeAttribute(value) + rewritten.slice(end);
  }
  return { html: rewritten, vendor: VENDOR_WHITELIST.filter((url) => used.has(url)) };
}
