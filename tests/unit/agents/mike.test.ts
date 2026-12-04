import { describe, expect, it } from "vitest";

import { normalizeDecision, settleIntent } from "@/lib/agents/mike";
import {
  MAX_REQUIREMENTS_PER_TURN,
  MAX_TITLE_CHARS,
  mikeOutputLenientSchema,
  mikeOutputSchema,
  runRequestSchema,
  type MikeDecision,
  type MikeOutput,
} from "@/lib/agents/schemas";
import { MAX_FILES } from "@/lib/runtime/contract";

const output = (overrides: Partial<MikeOutput> = {}): MikeOutput => ({
  intent: "create",
  reply: " 好的 ",
  brief: " 做一个页面 ",
  title: "记账本",
  icon: "💰",
  requirements: ["可以记账"],
  files: [{ path: "index.html", purpose: "页面" }],
  targetFiles: null,
  ...overrides,
});

describe("normalizeDecision", () => {
  it("trims text and omits the fields that are null", () => {
    expect(normalizeDecision(output({ intent: "question", title: null, icon: null, files: null }))).toEqual({
      intent: "question",
      reply: "好的",
      brief: "做一个页面",
      requirements: ["可以记账"],
    });
  });

  it("cuts the title to the limit by characters, not UTF-16 units", () => {
    const decision = normalizeDecision(output({ title: "  超级无敌 厉害的 记账本应用程序😀😀  " }));
    expect(Array.from(decision.title ?? "")).toHaveLength(MAX_TITLE_CHARS);
    expect(decision.title?.isWellFormed()).toBe(true);
  });

  it("keeps one emoji, even a multi-code-point one, and drops anything too long", () => {
    expect(normalizeDecision(output({ icon: " 👨‍👩‍👧 家庭" })).icon).toBe("👨‍👩‍👧");
    expect(normalizeDecision(output({ icon: "💰📒" })).icon).toBe("💰");
    expect(normalizeDecision(output({ icon: "  " })).icon).toBeUndefined();
  });

  it("drops empty and repeated requirements and caps their number", () => {
    const many = Array.from({ length: 12 }, (_, i) => `需求 ${i}`);
    expect(normalizeDecision(output({ requirements: ["a", " a ", "", "b"] })).requirements).toEqual(["a", "b"]);
    expect(normalizeDecision(output({ requirements: many })).requirements).toHaveLength(MAX_REQUIREMENTS_PER_TURN);
  });

  it("normalises planned paths, dropping invalid and repeated ones", () => {
    const decision = normalizeDecision(
      output({
        files: [
          { path: "./index.html", purpose: "  页面\n结构 " },
          { path: "index.html", purpose: "重复" },
          { path: "../secret.js", purpose: "非法" },
          { path: "src/app.ts", purpose: "不允许的类型" },
          { path: "js/app.js", purpose: "" },
        ],
      }),
    );
    expect(decision.files).toEqual([
      { path: "index.html", purpose: "页面 结构" },
      { path: "js/app.js", purpose: "" },
    ]);
  });

  it("caps planned files at the contract's file limit", () => {
    const files = Array.from({ length: MAX_FILES + 5 }, (_, i) => ({ path: `f${i}.js`, purpose: "" }));
    expect(normalizeDecision(output({ files })).files).toHaveLength(MAX_FILES);
  });

  it("normalises target files the same way", () => {
    const decision = normalizeDecision(output({ intent: "edit", targetFiles: ["./js/app.js", "js/app.js", "/etc/passwd"] }));
    expect(decision.targetFiles).toEqual(["js/app.js"]);
    expect(normalizeDecision(output({ targetFiles: ["bad path.js"] })).targetFiles).toBeUndefined();
  });
});

describe("settleIntent", () => {
  const decision = (overrides: Partial<MikeDecision> = {}): MikeDecision => ({
    intent: "create",
    reply: "好的",
    brief: "做一个页面",
    requirements: ["可以记账"],
    ...overrides,
  });

  it("without a version everything becomes a create", () => {
    for (const intent of ["create", "edit", "question"] as const) {
      expect(settleIntent(decision({ intent }), { hasVersion: false, userMessage: "x" }).intent).toBe("create");
    }
  });

  it("a forced create falls back to the user's words for the brief and the requirement", () => {
    const long = `做一个 ${"很".repeat(200)} 复杂的应用`;
    const settled = settleIntent(decision({ intent: "question", brief: "", requirements: [] }), {
      hasVersion: false,
      userMessage: long,
    });
    expect(settled.brief).toBe(long);
    expect(settled.requirements).toHaveLength(1);
    expect(Array.from(settled.requirements[0]).length).toBeLessThanOrEqual(81);
  });

  it("with a version, create becomes edit; edit and question stay", () => {
    const context = { hasVersion: true, userMessage: "x" };
    expect(settleIntent(decision({ intent: "create" }), context).intent).toBe("edit");
    expect(settleIntent(decision({ intent: "edit" }), context).intent).toBe("edit");
    expect(settleIntent(decision({ intent: "question" }), context).intent).toBe("question");
  });

  it("an edit without a brief takes the user's words; a question keeps its empty brief", () => {
    const context = { hasVersion: true, userMessage: "把主色换成绿色" };
    expect(settleIntent(decision({ intent: "edit", brief: "" }), context).brief).toBe("把主色换成绿色");
    expect(settleIntent(decision({ intent: "edit", brief: "改颜色" }), context).brief).toBe("改颜色");
    expect(settleIntent(decision({ intent: "question", brief: "" }), context).brief).toBe("");
  });
});

describe("schemas", () => {
  it("the strict output schema needs every key; the lenient one fills the gaps", () => {
    const partial = { intent: "edit", reply: "好", requirements: ["加筛选"] };
    expect(mikeOutputSchema.safeParse(partial).success).toBe(false);
    expect(mikeOutputLenientSchema.parse(partial)).toEqual({
      intent: "edit",
      reply: "好",
      brief: "",
      title: null,
      icon: null,
      requirements: ["加筛选"],
      files: null,
      targetFiles: null,
    });
    expect(mikeOutputLenientSchema.safeParse({ intent: "delete", reply: "x" }).success).toBe(false);
    expect(mikeOutputLenientSchema.safeParse("not an object").success).toBe(false);
  });

  it("validates run requests", () => {
    expect(runRequestSchema.parse({ trigger: "message", message: "  做个番茄钟  " })).toEqual({
      trigger: "message",
      message: "做个番茄钟",
    });
    expect(runRequestSchema.safeParse({ trigger: "message", message: "   " }).success).toBe(false);
    expect(runRequestSchema.safeParse({ trigger: "message", message: "x".repeat(4001) }).success).toBe(false);
    expect(runRequestSchema.safeParse({ trigger: "message" }).success).toBe(false);
    expect(runRequestSchema.safeParse({ trigger: "other", message: "x" }).success).toBe(false);

    const issue = { kind: "runtime", message: "boom", file: "js/app.js", line: 3 };
    expect(runRequestSchema.safeParse({ trigger: "fix", issues: [issue] }).success).toBe(true);
    expect(runRequestSchema.safeParse({ trigger: "fix", issues: [] }).success).toBe(false);
    expect(runRequestSchema.safeParse({ trigger: "fix", issues: Array(11).fill(issue) }).success).toBe(false);
    expect(runRequestSchema.safeParse({ trigger: "fix" }).success).toBe(false);
  });
});
