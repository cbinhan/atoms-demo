/**
 * Text helpers that count user-perceived characters rather than UTF-16 units,
 * so a cut never leaves half of a surrogate pair behind (Postgres rejects
 * lone surrogates in `text`).
 */

/** Cuts `text` to at most `max` code points; `ellipsis` is appended when cut. */
export function truncateChars(text: string, max: number, ellipsis = ""): string {
  if (text.length <= max) return text;
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return chars.slice(0, max).join("") + ellipsis;
}

/** Collapses every run of whitespace to one space and trims the ends. */
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
