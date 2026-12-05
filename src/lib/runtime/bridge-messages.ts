import { z } from "zod";

import { MAX_STORAGE_BYTES } from "@/lib/runtime/contract";

/**
 * Messages posted by the bridge script inside the sandboxed preview iframe
 * (SPEC §8.4), the `Issue` type shared by runtime errors and static checks,
 * and the helpers that map assembled-HTML line numbers back to source files.
 */

// ---------------------------------------------------------------------------
// Issue
// ---------------------------------------------------------------------------

export const ISSUE_KINDS = [
  "runtime",
  "rejection",
  "syntax",
  "reference",
  "contract",
  "truncated",
] as const;

export const MAX_ISSUE_MESSAGE_CHARS = 2000;
export const MAX_ISSUE_STACK_CHARS = 1024;

export const issueSchema = z.object({
  kind: z.enum(ISSUE_KINDS),
  message: z.string().max(MAX_ISSUE_MESSAGE_CHARS),
  file: z.string().max(200).optional(),
  line: z.number().int().nonnegative().optional(),
  col: z.number().int().nonnegative().optional(),
  stack: z.string().max(MAX_ISSUE_STACK_CHARS).optional(),
});

export type Issue = z.infer<typeof issueSchema>;

// ---------------------------------------------------------------------------
// Bridge messages
// ---------------------------------------------------------------------------

/** Every bridge message carries `__atoms: 1`. */
export const BRIDGE_MARKER = 1;

/** Bounds the bridge truncates to before posting; the schema rejects more. */
export const MAX_BRIDGE_MESSAGE_CHARS = MAX_ISSUE_MESSAGE_CHARS;
export const MAX_BRIDGE_STACK_CHARS = 4000;

const base = {
  __atoms: z.literal(BRIDGE_MARKER),
  /** Random id of the iframe document that sent the message. */
  doc: z.string().min(1).max(64),
};

const position = z.number().int().nonnegative().optional();
const messageText = z.string().max(MAX_BRIDGE_MESSAGE_CHARS);
const stackText = z.string().max(MAX_BRIDGE_STACK_CHARS).optional();
const storageKey = z.string().max(MAX_STORAGE_BYTES);
const storageValue = z.string().max(MAX_STORAGE_BYTES);

export const bridgeMessageSchema = z.union([
  z.object({ ...base, type: z.literal("ready"), versionId: z.string().max(200) }),
  z.object({
    ...base,
    type: z.literal("error"),
    message: messageText,
    line: position,
    col: position,
    stack: stackText,
  }),
  z.object({ ...base, type: z.literal("rejection"), message: messageText, stack: stackText }),
  z.object({
    ...base,
    type: z.literal("storage"),
    op: z.literal("set"),
    key: storageKey,
    value: storageValue,
  }),
  z.object({ ...base, type: z.literal("storage"), op: z.literal("remove"), key: storageKey }),
  z.object({ ...base, type: z.literal("storage"), op: z.literal("clear") }),
]);

export type BridgeMessage = z.infer<typeof bridgeMessageSchema>;
export type BridgeErrorMessage = Extract<BridgeMessage, { type: "error" }>;
export type BridgeRejectionMessage = Extract<BridgeMessage, { type: "rejection" }>;
export type BridgeStorageMessage = Extract<BridgeMessage, { type: "storage" }>;

/** The parts of a `MessageEvent` the parent page judges. */
export type BridgeEventLike = { source: unknown; origin: string; data: unknown };

/**
 * The bridge message carried by `event`, or null if the event must be
 * ignored (SPEC §8.4). The iframe runs untrusted, generated code, so all of
 * these must hold: it comes from our iframe's window, from the opaque origin
 * a sandbox without `allow-same-origin` has, carries the bridge marker, and
 * matches the schema.
 */
export function acceptBridgeEvent(event: BridgeEventLike, frame: unknown): BridgeMessage | null {
  if (!frame || event.source !== frame) return null;
  if (event.origin !== "null") return null;
  const data = event.data;
  if (typeof data !== "object" || data === null) return null;
  if ((data as { __atoms?: unknown }).__atoms !== BRIDGE_MARKER) return null;
  const parsed = bridgeMessageSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------
// Line mapping
// ---------------------------------------------------------------------------

export type LineMapSegment = {
  /** First line of the segment in the assembled HTML (1-based). */
  start: number;
  /** Last line of the segment in the assembled HTML (inclusive). */
  end: number;
  /** Source file the lines come from. */
  file: string;
  /** Line in `file` that `start` corresponds to (1-based). */
  sourceStart: number;
};

export type LineMap = LineMapSegment[];

export type SourceLocation = { file: string; line: number };

/** Maps a line of the assembled HTML back to its source file, if it has one. */
export function mapLine(lineMap: LineMap, line: number): SourceLocation | null {
  for (const segment of lineMap) {
    if (line >= segment.start && line <= segment.end) {
      return { file: segment.file, line: segment.sourceStart + (line - segment.start) };
    }
  }
  return null;
}

/** Stack frames of inline scripts in a srcdoc iframe look like `about:srcdoc:12:5`. */
const SRCDOC_FRAME = /about:srcdoc:(\d+)(?::(\d+))?/g;

function locateFromStack(stack: string, lineMap: LineMap): SourceLocation | null {
  for (const match of stack.matchAll(SRCDOC_FRAME)) {
    const location = mapLine(lineMap, Number(match[1]));
    if (location) return location;
  }
  return null;
}

function rewriteStack(stack: string, lineMap: LineMap): string {
  return stack.replace(SRCDOC_FRAME, (frame, line: string, col: string | undefined) => {
    const location = mapLine(lineMap, Number(line));
    if (!location) return frame;
    return `${location.file}:${location.line}${col ? `:${col}` : ""}`;
  });
}

/**
 * Converts a bridge `error` / `rejection` message into an `Issue` whose
 * location refers to the source file rather than the assembled HTML.
 */
export function toIssue(
  message: BridgeErrorMessage | BridgeRejectionMessage,
  lineMap: LineMap,
): Issue {
  let location: SourceLocation | null = null;
  let col: number | undefined;

  if (message.type === "error" && message.line) {
    location = mapLine(lineMap, message.line);
    if (location && message.col) col = message.col;
  }
  // Rejections carry no line; an error may point at platform code. Either way
  // the first stack frame inside a user file is the best location we have.
  if (!location && message.stack) {
    location = locateFromStack(message.stack, lineMap);
  }

  const issue: Issue = {
    kind: message.type === "error" ? "runtime" : "rejection",
    message: message.message.slice(0, MAX_ISSUE_MESSAGE_CHARS),
  };
  if (location) {
    issue.file = location.file;
    issue.line = location.line;
  }
  if (col !== undefined) issue.col = col;
  if (message.stack) {
    issue.stack = rewriteStack(message.stack, lineMap).slice(0, MAX_ISSUE_STACK_CHARS);
  }
  return issue;
}

/** Dedupe key (SPEC §8.4): message + file + line. */
export function issueKey(issue: Issue): string {
  return `${issue.message}\n${issue.file ?? ""}\n${issue.line ?? ""}`;
}
