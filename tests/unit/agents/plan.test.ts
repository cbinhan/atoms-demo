import { describe, expect, it } from "vitest";

import { mergePlan } from "@/lib/agents/plan";
import { MAX_PLAN_REQUIREMENTS, type ProjectPlan } from "@/lib/agents/schemas";

const plan: ProjectPlan = {
  requirements: [
    { id: "R1", text: "可以添加一笔支出" },
    { id: "R2", text: "按月统计合计" },
  ],
  files: [
    { path: "index.html", purpose: "页面结构" },
    { path: "js/app.js", purpose: "交互逻辑" },
  ],
};

describe("mergePlan", () => {
  it("create: numbers the requirements from R1 and takes over the planned files", () => {
    const result = mergePlan(
      null,
      {
        intent: "create",
        requirements: ["  记一笔账 ", "查看列表", ""],
        files: [
          { path: "index.html", purpose: "页面" },
          { path: "styles.css", purpose: "样式" },
        ],
      },
      null,
    );
    expect(result).toEqual({
      requirements: [
        { id: "R1", text: "记一笔账" },
        { id: "R2", text: "查看列表" },
      ],
      files: [
        { path: "index.html", purpose: "页面" },
        { path: "styles.css", purpose: "样式" },
      ],
    });
  });

  it("create: replaces an existing plan instead of adding to it", () => {
    const result = mergePlan(plan, { intent: "create", requirements: ["全新的需求"] }, null);
    expect(result.requirements).toEqual([{ id: "R1", text: "全新的需求" }]);
    expect(result.files).toEqual([]);
  });

  it("edit: appends only requirements that are new, continuing the numbering", () => {
    const result = mergePlan(
      plan,
      { intent: "edit", requirements: ["可以添加一笔支出。", "按月 统计合计", "支持导出 CSV"] },
      null,
    );
    expect(result.requirements).toEqual([...plan.requirements, { id: "R3", text: "支持导出 CSV" }]);
    expect(result.files).toEqual(plan.files);
  });

  it("dedupes ignoring case, spacing and final punctuation, also within one decision", () => {
    const result = mergePlan(
      null,
      { intent: "create", requirements: ["Export CSV", "export csv!", "Export  CSV。", "导入"] },
      null,
    );
    expect(result.requirements.map((item) => item.text)).toEqual(["Export CSV", "导入"]);
  });

  it("edit: ignores the decision's file plan", () => {
    const result = mergePlan(
      plan,
      { intent: "edit", requirements: [], files: [{ path: "other.js", purpose: "x" }] },
      null,
    );
    expect(result.files).toEqual(plan.files);
  });

  it("question and no decision leave the requirements alone", () => {
    expect(mergePlan(plan, { intent: "question", requirements: ["不该加入"] }, null)).toEqual(plan);
    expect(mergePlan(plan, null, null)).toEqual(plan);
    expect(mergePlan(null, null, null)).toEqual({ requirements: [], files: [] });
  });

  it("keeps the newest requirements when there are more than the cap, without reusing ids", () => {
    const many: ProjectPlan = {
      requirements: Array.from({ length: MAX_PLAN_REQUIREMENTS }, (_, index) => ({
        id: `R${index + 1}`,
        text: `需求 ${index + 1}`,
      })),
      files: [],
    };
    const result = mergePlan(many, { intent: "edit", requirements: ["新增 A", "新增 B"] }, null);
    expect(result.requirements).toHaveLength(MAX_PLAN_REQUIREMENTS);
    expect(result.requirements[0].id).toBe("R3");
    expect(result.requirements.at(-1)).toEqual({ id: `R${MAX_PLAN_REQUIREMENTS + 2}`, text: "新增 B" });

    const again = mergePlan(result, { intent: "edit", requirements: ["新增 C"] }, null);
    expect(again.requirements.at(-1)?.id).toBe(`R${MAX_PLAN_REQUIREMENTS + 3}`);
  });

  it("syncs the file list with the files that exist", () => {
    const result = mergePlan(plan, null, ["index.html", "styles.css", "js/store.js"]);
    expect(result.files).toEqual([
      { path: "index.html", purpose: "页面结构" },
      { path: "styles.css", purpose: "" },
      { path: "js/store.js", purpose: "" },
    ]);
  });

  it("drops planned files that Alex never wrote", () => {
    const result = mergePlan(
      null,
      {
        intent: "create",
        requirements: ["a"],
        files: [
          { path: "index.html", purpose: "页面" },
          { path: "js/chart.js", purpose: "图表" },
        ],
      },
      ["index.html"],
    );
    expect(result.files).toEqual([{ path: "index.html", purpose: "页面" }]);
  });

  it("does not mutate its inputs", () => {
    const before = structuredClone(plan);
    mergePlan(plan, { intent: "edit", requirements: ["新的"] }, ["index.html"]);
    expect(plan).toEqual(before);
  });
});
