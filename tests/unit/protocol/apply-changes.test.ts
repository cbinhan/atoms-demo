import { describe, expect, it } from "vitest";

import {
  ApplyChangesError,
  applyChanges,
  byteLength,
  normalizePath,
  type FileChange,
} from "@/lib/protocol/apply-changes";
import { MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES } from "@/lib/runtime/contract";

function issuesOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof ApplyChangesError) return error.issues;
    throw error;
  }
  throw new Error("expected ApplyChangesError");
}

describe("normalizePath", () => {
  it.each([
    ["index.html", "index.html"],
    ["./index.html", "index.html"],
    ["././js/app.js", "js/app.js"],
    ["  js/app.js  ", "js/app.js"],
    ["assets/logo-2.SVG", "assets/logo-2.SVG"],
    ["data/seed_v1.json", "data/seed_v1.json"],
  ])("accepts %j", (input, expected) => {
    expect(normalizePath(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "/index.html",
    "../index.html",
    "js/../../secret.js",
    "js/./app.js",
    "js//app.js",
    "js/",
    "js\\app.js",
    "C:\\app.js",
    "https://example.com/app.js",
    "js/my app.js",
    "js/应用.js",
    "app.ts",
    "image.png",
    "Makefile",
    ".js",
    "__proto__",
    `${"a".repeat(130)}.js`,
  ])("rejects %j", (input) => {
    const issues = issuesOf(() => normalizePath(input));
    expect(issues).toHaveLength(1);
    expect(issues[0].kind).toBe("contract");
  });
});

describe("applyChanges", () => {
  const prev = { "index.html": "<html></html>", "js/app.js": "var a = 1;" };

  it("writes, overwrites and deletes without mutating the input", () => {
    const frozen = Object.freeze({ ...prev });
    const changes: FileChange[] = [
      { type: "write", path: "./js/app.js", content: "var a = 2;" },
      { type: "write", path: "styles.css", content: "body{}" },
      { type: "delete", path: "index.html" },
      { type: "delete", path: "js/missing.js" },
    ];
    const next = applyChanges(frozen, changes);
    expect(next).toEqual({ "js/app.js": "var a = 2;", "styles.css": "body{}" });
    expect(frozen).toEqual(prev);
    expect(next).not.toBe(frozen);
  });

  it("applies changes in order", () => {
    expect(
      applyChanges({}, [
        { type: "write", path: "a.js", content: "1" },
        { type: "delete", path: "a.js" },
        { type: "write", path: "a.js", content: "2" },
        { type: "write", path: "a.js", content: "3" },
      ]),
    ).toEqual({ "a.js": "3" });
  });

  it("normalises line endings", () => {
    const next = applyChanges({}, [{ type: "write", path: "a.js", content: "a\r\nb\rc\n" }]);
    expect(next["a.js"]).toBe("a\nb\nc\n");
  });

  it("returns an equal copy for an empty change set", () => {
    const next = applyChanges(prev, []);
    expect(next).toEqual(prev);
    expect(next).not.toBe(prev);
  });

  it("reports every invalid path and applies nothing", () => {
    const issues = issuesOf(() =>
      applyChanges(prev, [
        { type: "write", path: "../a.js", content: "" },
        { type: "write", path: "ok.js", content: "" },
        { type: "delete", path: "/etc/passwd" },
        { type: "write", path: "app.tsx", content: "" },
      ]),
    );
    expect(issues).toHaveLength(3);
    expect(issues.every((issue) => issue.kind === "contract")).toBe(true);
    expect(issues[0].message).toContain("../a.js");
  });

  it("rejects more files than the contract allows", () => {
    const changes: FileChange[] = Array.from({ length: MAX_FILES + 1 }, (_, index) => ({
      type: "write",
      path: `js/f${index}.js`,
      content: "",
    }));
    expect(Object.keys(applyChanges({}, changes.slice(0, MAX_FILES)))).toHaveLength(MAX_FILES);
    const issues = issuesOf(() => applyChanges({}, changes));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain(String(MAX_FILES));
  });

  it("rejects an oversized file instead of truncating it", () => {
    const atLimit = "a".repeat(MAX_FILE_BYTES);
    expect(applyChanges({}, [{ type: "write", path: "a.js", content: atLimit }])["a.js"]).toBe(
      atLimit,
    );
    const issues = issuesOf(() =>
      applyChanges({}, [{ type: "write", path: "a.js", content: `${atLimit}a` }]),
    );
    expect(issues).toEqual([expect.objectContaining({ kind: "contract", file: "a.js" })]);
  });

  it("measures size in UTF-8 bytes", () => {
    expect(byteLength("中文")).toBe(6);
    // 3 bytes per character: under the limit by length, over it by bytes.
    const content = "中".repeat(Math.floor(MAX_FILE_BYTES / 3) + 1);
    expect(content.length).toBeLessThan(MAX_FILE_BYTES);
    expect(() => applyChanges({}, [{ type: "write", path: "a.js", content }])).toThrow(
      ApplyChangesError,
    );
  });

  it("rejects a total size over the limit, counting untouched files", () => {
    const chunk = "a".repeat(MAX_FILE_BYTES);
    const count = MAX_TOTAL_BYTES / MAX_FILE_BYTES;
    const full = Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`f${index}.js`, chunk]),
    );
    expect(applyChanges(full, [])).toEqual(full);
    const issues = issuesOf(() =>
      applyChanges(full, [{ type: "write", path: "extra.css", content: "a" }]),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].file).toBeUndefined();
  });

  it("allows shrinking back under the limits", () => {
    const chunk = "a".repeat(MAX_FILE_BYTES);
    const full = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`f${i}.js`, chunk]));
    const next = applyChanges(full, [
      { type: "delete", path: "f0.js" },
      { type: "write", path: "g.js", content: "1" },
    ]);
    expect(Object.keys(next)).toEqual(["f1.js", "f2.js", "f3.js", "f4.js", "g.js"]);
  });
});
