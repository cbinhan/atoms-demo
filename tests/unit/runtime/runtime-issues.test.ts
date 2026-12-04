import { describe, expect, it } from "vitest";

import type { Issue } from "@/lib/runtime/bridge-messages";
import {
  collectIssue,
  documentReady,
  issuesOf,
  MAX_RUNTIME_ISSUES,
  RUNTIME_ISSUE_WINDOW_MS,
  runtimeIssues,
} from "@/lib/runtime/runtime-issues";

const issue = (message: string, line = 1): Issue => ({ kind: "runtime", message, file: "js/app.js", line });

describe("runtime issues (SPEC §8.6)", () => {
  it("counts errors before ready and up to 4 seconds after it", () => {
    let state = runtimeIssues("v1:0");
    state = collectIssue(state, "v1:0", issue("before ready"), 0);
    state = documentReady(state, "v1:0", 1000);
    state = collectIssue(state, "v1:0", issue("just after"), 1000 + RUNTIME_ISSUE_WINDOW_MS);
    state = collectIssue(state, "v1:0", issue("too late"), 1001 + RUNTIME_ISSUE_WINDOW_MS);
    expect(issuesOf(state, "v1:0").map((i) => i.message)).toEqual(["before ready", "just after"]);
  });

  it("does not repeat an issue with the same message, file and line", () => {
    let state = runtimeIssues("k");
    state = collectIssue(state, "k", issue("boom"), 0);
    const again = collectIssue(state, "k", issue("boom"), 1);
    expect(again).toBe(state);
    expect(issuesOf(collectIssue(state, "k", issue("boom", 2), 2), "k")).toHaveLength(2);
  });

  it("a new document starts over", () => {
    let state = collectIssue(runtimeIssues("v1:0"), "v1:0", issue("old"), 0);
    expect(issuesOf(state, "v1:1")).toEqual([]);
    state = collectIssue(state, "v1:1", issue("new"), 10);
    expect(state.key).toBe("v1:1");
    expect(issuesOf(state, "v1:1").map((i) => i.message)).toEqual(["new"]);
  });

  it("a document that reloads itself opens the window again", () => {
    let state = documentReady(runtimeIssues("k"), "k", 0);
    state = documentReady(state, "k", 10_000);
    state = collectIssue(state, "k", issue("after reload"), 11_000);
    expect(issuesOf(state, "k")).toHaveLength(1);
  });

  it("keeps at most a bounded number", () => {
    let state = runtimeIssues("k");
    for (let i = 0; i < MAX_RUNTIME_ISSUES + 5; i++) state = collectIssue(state, "k", issue(`e${i}`), 0);
    expect(issuesOf(state, "k")).toHaveLength(MAX_RUNTIME_ISSUES);
  });
});
