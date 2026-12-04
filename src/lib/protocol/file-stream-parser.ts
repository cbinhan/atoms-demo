/**
 * Incremental parser for Alex's output protocol (SPEC §7):
 *
 *   (optional one-line note)
 *   <file path="index.html">…full content…</file>
 *   <delete path="js/old.js" />
 *   <summary>…</summary>
 *
 * The parser is chunk-agnostic: however the input is split across `push`
 * calls, the resulting events are the same once adjacent `file_chunk` events
 * are concatenated. For every file, the concatenation of its `file_chunk`
 * events equals `file_end.content`.
 */

export type ParserEvent =
  | { type: "text"; text: string }
  | { type: "file_start"; path: string }
  | { type: "file_chunk"; path: string; chunk: string }
  | { type: "file_end"; path: string; content: string; truncated?: boolean }
  | { type: "delete"; path: string }
  | { type: "summary"; text: string };

type TagName = "file" | "delete" | "summary";

type TagMatch =
  | { kind: "need-more" }
  | { kind: "none" }
  | { kind: "file"; raw: string; path: string; selfClosing: boolean }
  | { kind: "delete"; raw: string; path: string }
  | { kind: "summary"; raw: string }
  | { kind: "close"; raw: string; name: TagName };

type State =
  | { kind: "text" }
  | {
      kind: "file";
      path: string;
      /** False until the leading newline / opening fence has been handled. */
      started: boolean;
      /** An opening ``` fence line was stripped, so a closing one is too. */
      fenced: boolean;
      /** Content already emitted as `file_chunk` events. */
      emitted: string;
    }
  | { kind: "summary"; openTag: string; scanFrom: number };

/** A `<…` longer than this without a `>` is treated as plain text. */
const MAX_TAG_LENGTH = 512;

const TAG_PREFIXES = ["</file", "</delete", "</summary", "<file", "<delete", "<summary"];

const PATH_ATTR = String.raw`path\s*=\s*(?:"([^"]*)"|'([^']*)')`;
const FILE_OPEN = new RegExp(String.raw`^<file\s+(?:[^>]*?\s)?${PATH_ATTR}[^>]*>$`, "i");
const DELETE_OPEN = new RegExp(String.raw`^<delete\s+(?:[^>]*?\s)?${PATH_ATTR}[^>]*>$`, "i");
const SUMMARY_OPEN = /^<summary\s*>$/i;
const CLOSE_TAG = /^<\/(file|delete|summary)\s*>$/i;

const FILE_CLOSE = /<\/file\s*>/i;
/** A buffer tail that may still grow into `</file>`. */
const FILE_CLOSE_PREFIX = /^<(?:\/(?:f(?:i(?:l(?:e\s*)?)?)?)?)?$/i;
/** Same, but only once at least `</` is present (used for truncated files). */
const FILE_CLOSE_PARTIAL = /<\/(?:f(?:i(?:l(?:e\s*)?)?)?)?$/i;

/** An opening fence line, e.g. "```js\n". */
const OPEN_FENCE = /^```[^\n`<]{0,60}\n/;
/** Input that may still grow into an opening fence line. */
const OPEN_FENCE_PREFIX = /^(?:`{0,2}|```[^\n`<]{0,60})$/;
/** A closing fence on the last line. */
const CLOSE_FENCE = /(?:^|\n)[ \t]*```[ \t]*$/;
/** A line holding nothing but a fence, in text outside tags. */
const FENCE_ONLY_LINE = /^[ \t]*```[\w-]*[ \t]*$/;

const NEED_MORE: TagMatch = { kind: "need-more" };
const NONE: TagMatch = { kind: "none" };

/**
 * Classifies the tag starting at `s[0] === "<"`. The result depends only on
 * the characters of `s`, never on how they arrived, so parsing is independent
 * of chunk boundaries. `final` means no more input will follow.
 */
function matchTag(s: string, final: boolean): TagMatch {
  const head = s.slice(0, 10).toLowerCase();

  let prefix: string | undefined;
  for (const candidate of TAG_PREFIXES) {
    if (head.startsWith(candidate)) {
      const boundary = s[candidate.length];
      if (boundary === undefined) return final ? NONE : NEED_MORE;
      // "<filename>" is not "<file …>".
      if (!/[\s>/]/.test(boundary)) return NONE;
      prefix = candidate;
      break;
    }
    if (candidate.startsWith(head)) return final ? NONE : NEED_MORE;
  }
  if (!prefix) return NONE;

  const gt = s.slice(0, MAX_TAG_LENGTH).indexOf(">");
  if (gt === -1) {
    return !final && s.length < MAX_TAG_LENGTH ? NEED_MORE : NONE;
  }
  const raw = s.slice(0, gt + 1);

  if (prefix.startsWith("</")) {
    const close = CLOSE_TAG.exec(raw);
    return close ? { kind: "close", raw, name: close[1].toLowerCase() as TagName } : NONE;
  }
  if (prefix === "<file") {
    const open = FILE_OPEN.exec(raw);
    if (!open) return NONE;
    const path = (open[1] ?? open[2] ?? "").trim();
    return { kind: "file", raw, path, selfClosing: raw.endsWith("/>") };
  }
  if (prefix === "<delete") {
    const open = DELETE_OPEN.exec(raw);
    if (!open) return NONE;
    return { kind: "delete", raw, path: (open[1] ?? open[2] ?? "").trim() };
  }
  return SUMMARY_OPEN.test(raw) ? { kind: "summary", raw } : NONE;
}

/** Trims a run of text outside tags; drops lines that only hold a fence. */
function cleanText(text: string): string {
  return text
    .split("\n")
    .filter((line) => !FENCE_ONLY_LINE.test(line))
    .join("\n")
    .trim();
}

/**
 * Removes what does not belong to the file: the last newline before `</file>`
 * and, when the content was fenced, the closing fence line.
 */
function trimFileTail(raw: string, fenced: boolean): string {
  let content = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
  if (fenced) {
    const fence = CLOSE_FENCE.exec(content);
    if (fence) content = content.slice(0, fence.index);
  }
  return content;
}

/**
 * Index from which the buffer must be held back while streaming a file,
 * because `trimFileTail` or a later `</file>` might still claim it: a partial
 * closing tag, a trailing newline and a closing fence line. Holding back more
 * than strictly needed is harmless; emitting too much is not.
 */
function holdIndex(buf: string): number {
  let i = buf.length;

  const lt = buf.lastIndexOf("<");
  if (lt !== -1 && FILE_CLOSE_PREFIX.test(buf.slice(lt))) i = lt;

  const isBlank = (index: number) => buf[index] === " " || buf[index] === "\t";

  if (i > 0 && buf[i - 1] === "\n") i--;
  while (i > 0 && isBlank(i - 1)) i--;
  for (let ticks = 0; i > 0 && ticks < 3 && buf[i - 1] === "`"; ticks++) i--;
  while (i > 0 && isBlank(i - 1)) i--;
  if (i > 0 && buf[i - 1] === "\n") i--;

  return i;
}

export class FileStreamParser {
  /** Unprocessed input, with line endings already normalised to "\n". */
  private buf = "";
  /** The previous chunk ended with "\r"; it may be the first half of "\r\n". */
  private pendingCR = false;
  /** Text outside tags collected since the last tag. */
  private text = "";
  private state: State = { kind: "text" };

  push(chunk: string): ParserEvent[] {
    const events: ParserEvent[] = [];
    this.buf += this.normalizeNewlines(chunk);
    this.drain(events, false);
    return events;
  }

  /** Flushes everything; an unclosed file is reported with `truncated: true`. */
  end(): ParserEvent[] {
    const events: ParserEvent[] = [];
    if (this.pendingCR) {
      this.pendingCR = false;
      this.buf += "\n";
    }
    this.drain(events, true);

    const state = this.state;
    if (state.kind === "file") {
      const raw = state.emitted + this.buf.replace(FILE_CLOSE_PARTIAL, "");
      this.finishFile(state, raw, events, true);
    } else if (state.kind === "summary") {
      const text = this.buf.trim();
      if (text) events.push({ type: "summary", text });
    } else {
      this.text += this.buf;
    }
    this.buf = "";
    this.state = { kind: "text" };
    this.flushText(events);
    return events;
  }

  private normalizeNewlines(chunk: string): string {
    let s = chunk;
    if (this.pendingCR) {
      this.pendingCR = false;
      s = "\r" + s;
    }
    if (s.endsWith("\r")) {
      this.pendingCR = true;
      s = s.slice(0, -1);
    }
    return s.replace(/\r\n?/g, "\n");
  }

  private drain(events: ParserEvent[], final: boolean): void {
    for (;;) {
      const state = this.state;
      let progressed: boolean;
      if (state.kind === "text") progressed = this.stepText(events, final);
      else if (state.kind === "file") progressed = this.stepFile(state, events, final);
      else progressed = this.stepSummary(state, events, final);
      if (!progressed) return;
    }
  }

  private flushText(events: ParserEvent[]): void {
    const text = cleanText(this.text);
    this.text = "";
    if (text) events.push({ type: "text", text });
  }

  private stepText(events: ParserEvent[], final: boolean): boolean {
    const lt = this.buf.indexOf("<");
    if (lt === -1) {
      this.text += this.buf;
      this.buf = "";
      return false;
    }
    this.text += this.buf.slice(0, lt);
    this.buf = this.buf.slice(lt);

    const tag = matchTag(this.buf, final);
    switch (tag.kind) {
      case "need-more":
        return false;
      case "none":
        this.text += "<";
        this.buf = this.buf.slice(1);
        return true;
      case "close":
        // A closing tag with nothing open: drop it.
        this.buf = this.buf.slice(tag.raw.length);
        return true;
      case "delete":
        this.flushText(events);
        events.push({ type: "delete", path: tag.path });
        this.buf = this.buf.slice(tag.raw.length);
        return true;
      case "summary":
        this.flushText(events);
        this.buf = this.buf.slice(tag.raw.length);
        this.state = { kind: "summary", openTag: tag.raw, scanFrom: 0 };
        return true;
      case "file":
        this.flushText(events);
        events.push({ type: "file_start", path: tag.path });
        this.buf = this.buf.slice(tag.raw.length);
        if (tag.selfClosing) {
          events.push({ type: "file_end", path: tag.path, content: "" });
        } else {
          this.state = {
            kind: "file",
            path: tag.path,
            started: false,
            fenced: false,
            emitted: "",
          };
        }
        return true;
    }
  }

  private stepFile(
    state: Extract<State, { kind: "file" }>,
    events: ParserEvent[],
    final: boolean,
  ): boolean {
    if (!state.started) {
      if (this.buf === "" && !final) return false;
      let offset = this.buf.startsWith("\n") ? 1 : 0;
      // Markdown may legitimately start and end with a code fence.
      if (!state.path.toLowerCase().endsWith(".md")) {
        const rest = this.buf.slice(offset);
        const fence = OPEN_FENCE.exec(rest);
        if (fence) {
          offset += fence[0].length;
          state.fenced = true;
        } else if (!final && OPEN_FENCE_PREFIX.test(rest)) {
          return false;
        }
      }
      this.buf = this.buf.slice(offset);
      state.started = true;
    }

    const close = FILE_CLOSE.exec(this.buf);
    if (close) {
      const raw = state.emitted + this.buf.slice(0, close.index);
      this.buf = this.buf.slice(close.index + close[0].length);
      this.state = { kind: "text" };
      this.finishFile(state, raw, events, false);
      return true;
    }
    if (final) return false;

    const hold = holdIndex(this.buf);
    if (hold > 0) {
      const chunk = this.buf.slice(0, hold);
      state.emitted += chunk;
      this.buf = this.buf.slice(hold);
      events.push({ type: "file_chunk", path: state.path, chunk });
    }
    return false;
  }

  private finishFile(
    state: Extract<State, { kind: "file" }>,
    raw: string,
    events: ParserEvent[],
    truncated: boolean,
  ): void {
    const content = trimFileTail(raw, state.fenced);
    const rest = content.slice(state.emitted.length);
    if (rest) events.push({ type: "file_chunk", path: state.path, chunk: rest });
    events.push(
      truncated
        ? { type: "file_end", path: state.path, content, truncated: true }
        : { type: "file_end", path: state.path, content },
    );
  }

  private stepSummary(
    state: Extract<State, { kind: "summary" }>,
    events: ParserEvent[],
    final: boolean,
  ): boolean {
    for (;;) {
      const lt = this.buf.indexOf("<", state.scanFrom);
      if (lt === -1) {
        state.scanFrom = this.buf.length;
        return false;
      }
      const tag = matchTag(this.buf.slice(lt), final);
      if (tag.kind === "need-more") {
        state.scanFrom = lt;
        return false;
      }
      if (tag.kind === "close" && tag.name === "summary") {
        const text = this.buf.slice(0, lt).trim();
        if (text) events.push({ type: "summary", text });
        this.buf = this.buf.slice(lt + tag.raw.length);
        this.state = { kind: "text" };
        return true;
      }
      if (tag.kind === "file" || tag.kind === "delete") {
        // The "<summary>" was only mentioned in prose; give it back as text
        // and let the real tag be parsed normally.
        this.text += state.openTag + this.buf.slice(0, lt);
        this.buf = this.buf.slice(lt);
        this.state = { kind: "text" };
        return true;
      }
      state.scanFrom = lt + 1;
    }
  }
}
