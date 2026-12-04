import { describe, expect, it } from "vitest";

import { fixRequest, fixRequestText, issueLocation } from "@/lib/agents/fix-request";
import { MAX_FIX_ISSUES, runRequestSchema } from "@/lib/agents/schemas";
import type { Issue } from "@/lib/runtime/bridge-messages";

const issue = (overrides: Partial<Issue> = {}): Issue => ({
  kind: "runtime",
  message: "boom",
  file: "js/app.js",
  line: 7,
  ...overrides,
});

describe("issueLocation", () => {
  it("is file:line, the file alone, or nothing", () => {
    expect(issueLocation(issue())).toBe("js/app.js:7");
    expect(issueLocation(issue({ line: undefined }))).toBe("js/app.js");
    expect(issueLocation(issue({ file: undefined }))).toBe("");
  });
});

describe("fixRequestText", () => {
  it("lists the issues under a heading that counts them", () => {
    expect(fixRequestText([issue(), issue({ file: undefined, message: "Script error." })])).toBe(
      "请修复以下 2 个问题：\n- js/app.js:7 boom\n- Script error.",
    );
  });

  it("uses the user's own words as the heading when there are some", () => {
    expect(fixRequestText([issue()], "  点按钮会报错 ")).toBe("点按钮会报错\n- js/app.js:7 boom");
  });

  it("keeps each line short and on one line", () => {
    const text = fixRequestText([issue({ message: `a\nb ${"x".repeat(500)}` })]);
    expect(text.split("\n")).toHaveLength(2);
    expect(text.split("\n")[1].startsWith("- js/app.js:7 a b x")).toBe(true);
    expect(Array.from(text.split("\n")[1]).length).toBeLessThan(230);
  });
});

describe("fixRequest", () => {
  it("is a valid run request with at most the allowed issues and no stacks", () => {
    const many = Array.from({ length: MAX_FIX_ISSUES + 3 }, (_, i) =>
      issue({ message: `e${i}`, stack: "at js/app.js:7" }),
    );
    const request = fixRequest(many);
    expect(request.issues).toHaveLength(MAX_FIX_ISSUES);
    expect(request.issues.every((item) => item.stack === undefined)).toBe(true);
    expect(runRequestSchema.safeParse(request).success).toBe(true);
  });
});
