import { describe, expect, it } from "vitest";

import {
  acceptBridgeEvent,
  MAX_BRIDGE_MESSAGE_CHARS,
  MAX_ISSUE_STACK_CHARS,
  bridgeMessageSchema,
  issueKey,
  issueSchema,
  mapLine,
  toIssue,
  type BridgeErrorMessage,
  type BridgeRejectionMessage,
  type LineMap,
} from "@/lib/runtime/bridge-messages";
import { MAX_STORAGE_BYTES } from "@/lib/runtime/contract";

const base = { __atoms: 1, doc: "d1" };
const accepts = (value: unknown) => bridgeMessageSchema.safeParse(value).success;

describe("bridgeMessageSchema", () => {
  it.each([
    ["ready", { ...base, type: "ready", versionId: "v1" }],
    ["error with position", { ...base, type: "error", message: "boom", line: 12, col: 3, stack: "s" }],
    ["error without position", { ...base, type: "error", message: "Script error." }],
    ["error at line 0", { ...base, type: "error", message: "Script error.", line: 0, col: 0 }],
    ["rejection", { ...base, type: "rejection", message: "nope", stack: "s" }],
    ["rejection without stack", { ...base, type: "rejection", message: "nope" }],
    ["storage set", { ...base, type: "storage", op: "set", key: "k", value: "" }],
    ["storage remove", { ...base, type: "storage", op: "remove", key: "k" }],
    ["storage clear", { ...base, type: "storage", op: "clear" }],
  ])("accepts %s", (_name, message) => {
    expect(accepts(message)).toBe(true);
  });

  it.each([
    ["no marker", { doc: "d1", type: "ready", versionId: "v1" }],
    ["marker as string", { ...base, __atoms: "1", type: "ready", versionId: "v1" }],
    ["wrong marker", { ...base, __atoms: 2, type: "ready", versionId: "v1" }],
    ["no doc id", { __atoms: 1, type: "ready", versionId: "v1" }],
    ["empty doc id", { ...base, doc: "", type: "ready", versionId: "v1" }],
    ["unknown type", { ...base, type: "navigate", url: "https://example.com" }],
    ["ready without versionId", { ...base, type: "ready" }],
    ["error without message", { ...base, type: "error" }],
    ["error with a non-string message", { ...base, type: "error", message: { toString: 1 } }],
    ["error with a string line", { ...base, type: "error", message: "m", line: "12" }],
    ["error with a negative line", { ...base, type: "error", message: "m", line: -1 }],
    ["error with a fractional line", { ...base, type: "error", message: "m", line: 1.5 }],
    ["over-long message", { ...base, type: "error", message: "m".repeat(MAX_BRIDGE_MESSAGE_CHARS + 1) }],
    ["storage set without value", { ...base, type: "storage", op: "set", key: "k" }],
    ["storage set with a number", { ...base, type: "storage", op: "set", key: "k", value: 5 }],
    ["storage remove without key", { ...base, type: "storage", op: "remove" }],
    ["unknown storage op", { ...base, type: "storage", op: "drop" }],
    [
      "storage value over the cap",
      { ...base, type: "storage", op: "set", key: "k", value: "v".repeat(MAX_STORAGE_BYTES + 1) },
    ],
    ["null", null],
    ["a string", "ready"],
    ["an array", [1]],
  ])("rejects %s", (_name, message) => {
    expect(accepts(message)).toBe(false);
  });

  it("drops unknown fields", () => {
    const parsed = bridgeMessageSchema.parse({ ...base, type: "storage", op: "clear", extra: 1 });
    expect(parsed).toEqual({ ...base, type: "storage", op: "clear" });
  });
});

const lineMap: LineMap = [
  { start: 1, end: 3, file: "index.html", sourceStart: 1 },
  { start: 80, end: 84, file: "index.html", sourceStart: 3 },
  { start: 86, end: 90, file: "js/app.js", sourceStart: 1 },
  { start: 92, end: 92, file: "index.html", sourceStart: 8 },
];

describe("mapLine", () => {
  it("maps assembled lines back to source lines", () => {
    expect(mapLine(lineMap, 1)).toEqual({ file: "index.html", line: 1 });
    expect(mapLine(lineMap, 84)).toEqual({ file: "index.html", line: 7 });
    expect(mapLine(lineMap, 86)).toEqual({ file: "js/app.js", line: 1 });
    expect(mapLine(lineMap, 90)).toEqual({ file: "js/app.js", line: 5 });
    expect(mapLine(lineMap, 92)).toEqual({ file: "index.html", line: 8 });
  });

  it("returns null for platform lines and out-of-range lines", () => {
    expect(mapLine(lineMap, 4)).toBeNull();
    expect(mapLine(lineMap, 85)).toBeNull();
    expect(mapLine(lineMap, 0)).toBeNull();
    expect(mapLine(lineMap, 1000)).toBeNull();
    expect(mapLine([], 1)).toBeNull();
  });
});

describe("toIssue", () => {
  const error = (fields: Partial<BridgeErrorMessage>): BridgeErrorMessage => ({
    __atoms: 1,
    doc: "d1",
    type: "error",
    message: "Uncaught ReferenceError: undefinedFn is not defined",
    ...fields,
  });
  const rejection = (fields: Partial<BridgeRejectionMessage>): BridgeRejectionMessage => ({
    __atoms: 1,
    doc: "d1",
    type: "rejection",
    message: "Error: load failed",
    ...fields,
  });

  it("maps an error's line and rewrites its stack", () => {
    const issue = toIssue(
      error({
        line: 88,
        col: 5,
        stack:
          "ReferenceError: undefinedFn is not defined\n    at render (about:srcdoc:88:5)\n    at about:srcdoc:90:1\n    at about:srcdoc:40:3",
      }),
      lineMap,
    );
    expect(issue).toEqual({
      kind: "runtime",
      message: "Uncaught ReferenceError: undefinedFn is not defined",
      file: "js/app.js",
      line: 3,
      col: 5,
      stack:
        "ReferenceError: undefinedFn is not defined\n    at render (js/app.js:3:5)\n    at js/app.js:5:1\n    at about:srcdoc:40:3",
    });
    expect(issueSchema.safeParse(issue).success).toBe(true);
  });

  it("leaves errors without a usable position unlocated", () => {
    expect(toIssue(error({ message: "Script error." }), lineMap)).toEqual({
      kind: "runtime",
      message: "Script error.",
    });
    expect(toIssue(error({ line: 0, col: 0 }), lineMap).file).toBeUndefined();
    // Line 40 is platform code and there is no stack to fall back on.
    expect(toIssue(error({ line: 40, col: 2 }), lineMap)).toEqual({
      kind: "runtime",
      message: "Uncaught ReferenceError: undefinedFn is not defined",
    });
  });

  it("falls back to the first user frame of the stack", () => {
    const issue = toIssue(
      error({ line: 40, stack: "Error: x\n at about:srcdoc:40:1\n at about:srcdoc:82:9" }),
      lineMap,
    );
    expect(issue).toMatchObject({ file: "index.html", line: 5 });
    expect(issue.col).toBeUndefined();
  });

  it("locates rejections from their stack", () => {
    expect(
      toIssue(rejection({ stack: "Error: load failed\n    at load (about:srcdoc:87:11)" }), lineMap),
    ).toEqual({
      kind: "rejection",
      message: "Error: load failed",
      file: "js/app.js",
      line: 2,
      stack: "Error: load failed\n    at load (js/app.js:2:11)",
    });
    expect(toIssue(rejection({}), lineMap)).toEqual({
      kind: "rejection",
      message: "Error: load failed",
    });
  });

  it("understands Firefox / Safari style frames", () => {
    const issue = toIssue(rejection({ stack: "load@about:srcdoc:89:7\n@about:srcdoc:90:1" }), lineMap);
    expect(issue).toMatchObject({ file: "js/app.js", line: 4 });
    expect(issue.stack).toBe("load@js/app.js:4:7\n@js/app.js:5:1");
  });

  it("truncates the stack to 1KB", () => {
    const issue = toIssue(error({ stack: "x".repeat(3000) }), lineMap);
    expect(issue.stack).toHaveLength(MAX_ISSUE_STACK_CHARS);
    expect(issueSchema.safeParse(issue).success).toBe(true);
  });
});

describe("issueKey", () => {
  it("identifies issues by message, file and line", () => {
    const issue = { kind: "runtime" as const, message: "boom", file: "js/app.js", line: 3 };
    expect(issueKey(issue)).toBe(issueKey({ ...issue, col: 9, stack: "other" }));
    expect(issueKey(issue)).not.toBe(issueKey({ ...issue, line: 4 }));
    expect(issueKey(issue)).not.toBe(issueKey({ ...issue, file: "js/util.js" }));
    expect(issueKey(issue)).not.toBe(issueKey({ ...issue, message: "bang" }));
    expect(issueKey({ kind: "runtime", message: "boom" })).not.toBe(issueKey(issue));
  });
});

describe("acceptBridgeEvent (SPEC §8.4, hard rule 2)", () => {
  const frame = { name: "our iframe's window" };
  const ready = { ...base, type: "ready", versionId: "v1" };
  const event = (fields: Partial<{ source: unknown; origin: string; data: unknown }> = {}) => ({
    source: frame,
    origin: "null",
    data: ready,
    ...fields,
  });

  it("accepts a valid message from our sandboxed iframe", () => {
    expect(acceptBridgeEvent(event(), frame)).toEqual(ready);
  });

  it("ignores a message from any other window", () => {
    expect(acceptBridgeEvent(event({ source: { name: "another" } }), frame)).toBeNull();
    expect(acceptBridgeEvent(event({ source: null }), frame)).toBeNull();
    // No iframe mounted: nothing can be ours.
    expect(acceptBridgeEvent(event({ source: undefined }), undefined)).toBeNull();
    expect(acceptBridgeEvent(event({ source: null }), null)).toBeNull();
  });

  it("ignores a message from a real origin, even this site's", () => {
    expect(acceptBridgeEvent(event({ origin: "http://localhost:3000" }), frame)).toBeNull();
    expect(acceptBridgeEvent(event({ origin: "https://evil.example" }), frame)).toBeNull();
  });

  it("ignores a message without the bridge marker", () => {
    expect(acceptBridgeEvent(event({ data: { ...ready, __atoms: 2 } }), frame)).toBeNull();
    expect(acceptBridgeEvent(event({ data: { ...ready, __atoms: "1" } }), frame)).toBeNull();
    expect(acceptBridgeEvent(event({ data: "ready" }), frame)).toBeNull();
    expect(acceptBridgeEvent(event({ data: null }), frame)).toBeNull();
  });

  it("ignores a marked message that does not match the schema", () => {
    expect(acceptBridgeEvent(event({ data: { ...base, type: "navigate", url: "/" } }), frame)).toBeNull();
    expect(acceptBridgeEvent(event({ data: { ...base, type: "ready" } }), frame)).toBeNull();
  });
});
