import { describe, expect, it } from "vitest";

import type { ProjectPlan } from "@/lib/agents/schemas";
import {
  buildAlexContext,
  buildMikeContext,
  buildRepairContext,
  estimateTokens,
  MAX_TURN_USER_CHARS,
  recentTurns,
  selectFileBodies,
} from "@/lib/context/builder";
import { RUNTIME_CONTRACT_PROMPT } from "@/lib/runtime/contract";
import type { MessageDTO } from "@/lib/sse/events";

const plan: ProjectPlan = {
  requirements: [
    { id: "R1", text: "可以添加一笔支出" },
    { id: "R2", text: "按月统计合计" },
  ],
  files: [
    { path: "index.html", purpose: "页面结构" },
    { path: "js/app.js", purpose: "" },
  ],
};

const files = {
  "js/app.js": "console.log('app-body');\n",
  "index.html": '<!doctype html>\n<link rel="stylesheet" href="styles.css">\n<script src="js/app.js"></script>\n',
  "styles.css": "body { color: teal; }\n",
};

let clock = 0;
function message(partial: Partial<MessageDTO> & Pick<MessageDTO, "role" | "runId">): MessageDTO {
  clock += 1;
  return {
    id: `m${clock}`,
    projectId: "p1",
    agent: null,
    kind: "text",
    content: "",
    data: null,
    steps: null,
    meta: null,
    createdAt: new Date(clock * 1000).toISOString(),
    ...partial,
  };
}

function turn(runId: string, user: string, summary: string | null): MessageDTO[] {
  const result = [
    message({ runId, role: "user", content: user }),
    message({ runId, role: "agent", agent: "mike", kind: summary === null ? "text" : "plan", content: "好的" }),
  ];
  if (summary !== null) {
    result.push(
      message({
        runId,
        role: "agent",
        agent: "alex",
        kind: "code",
        data: { type: "code", summary, versionId: "v", versionNumber: 1, issues: [] },
      }),
    );
  }
  return result;
}

describe("recentTurns", () => {
  it("pairs the user's words with Alex's summary, oldest first", () => {
    const messages = [...turn("r1", "做一个记账本", "完成了记账本 v1"), ...turn("r2", "换成绿色", "主色改为绿色")];
    expect(recentTurns(messages, null)).toEqual([
      { user: "做一个记账本", outcome: "完成了记账本 v1" },
      { user: "换成绿色", outcome: "主色改为绿色" },
    ]);
  });

  it("keeps only the last three turns", () => {
    const messages = ["a", "b", "c", "d", "e"].flatMap((name) => turn(`r-${name}`, name, `did ${name}`));
    expect(recentTurns(messages, null).map((item) => item.user)).toEqual(["c", "d", "e"]);
  });

  it("leaves out the current run", () => {
    const messages = [...turn("r1", "第一轮", "v1"), message({ runId: "r2", role: "user", content: "这一轮" })];
    expect(recentTurns(messages, "r2")).toEqual([{ user: "第一轮", outcome: "v1" }]);
  });

  it("skips runs without any agent result, so failures do not use up the window", () => {
    const messages = [
      ...turn("r1", "第一轮", "v1"),
      message({ runId: "r2", role: "user", content: "失败的一轮" }),
      message({ runId: "r2", role: "system", kind: "error", content: "模型出错" }),
      message({ runId: "r3", role: "user", content: "被停止的一轮" }),
      message({ runId: "r3", role: "system", content: "已停止" }),
      message({ runId: null, role: "system", content: "没有 run 的消息" }),
    ];
    expect(recentTurns(messages, null)).toEqual([{ user: "第一轮", outcome: "v1" }]);
  });

  it("marks a turn that Mike answered without code", () => {
    const [only] = recentTurns(turn("r1", "数据存在哪里？", null), null);
    expect(only.user).toBe("数据存在哪里？");
    expect(only.outcome).toContain("没有改动代码");
  });

  it("cuts the user's words to 500 characters without splitting a surrogate pair", () => {
    const long = "😀".repeat(MAX_TURN_USER_CHARS + 20);
    const [only] = recentTurns(turn("r1", long, "ok"), null);
    expect(Array.from(only.user)).toHaveLength(MAX_TURN_USER_CHARS + 1);
    expect(only.user.endsWith("😀…")).toBe(true);
    expect(only.user.isWellFormed()).toBe(true);
  });
});

describe("selectFileBodies", () => {
  it("includes everything while it fits, entry file first", () => {
    expect(selectFileBodies(files)).toEqual({
      included: ["index.html", "js/app.js", "styles.css"],
      omitted: [],
    });
  });

  it("over budget: target files, then the entry file, then what they reference", () => {
    const big = {
      "index.html": '<script src="js/a.js"></script><script src="js/b.js"></script>',
      "js/a.js": "a".repeat(300),
      "js/b.js": "b".repeat(300),
      "js/target.js": "t".repeat(300),
      "notes.md": "n".repeat(300),
    };
    // 100 tokens per script file; the entry file costs 21.
    const selection = selectFileBodies(big, ["js/target.js", "missing.js"], 230);
    expect(selection.included).toEqual(["js/target.js", "index.html", "js/a.js"]);
    expect(selection.omitted).toEqual(["js/b.js", "notes.md"]);
  });

  it("skips a file that does not fit and still adds smaller ones after it", () => {
    const mixed = {
      "index.html": '<script src="js/huge.js"></script><link rel="stylesheet" href="s.css">',
      "js/huge.js": "x".repeat(3000),
      "s.css": "y".repeat(30),
      "other.js": "z".repeat(3000),
    };
    const selection = selectFileBodies(mixed, [], 100);
    expect(selection.included).toEqual(["index.html", "s.css"]);
  });
});

describe("estimateTokens", () => {
  it("is a third of the characters, rounded up", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(2);
  });
});

describe("buildMikeContext", () => {
  const context = buildMikeContext({
    plan,
    files,
    versionNumber: null,
    turns: [{ user: "做一个记账本", outcome: "完成了 v1" }],
    userMessage: "加一个按月筛选",
  });

  it("has the role prompt, plan, manifest, recent turns and the user's message", () => {
    expect(context.system).toContain("你是 Mike");
    expect(context.prompt).toContain("R1 可以添加一笔支出");
    expect(context.prompt).toContain("index.html：页面结构");
    expect(context.prompt).toMatch(/- index\.html（\d+B）/);
    expect(context.prompt).toContain("用户：做一个记账本");
    expect(context.prompt).toContain("结果：完成了 v1");
    expect(context.prompt).toContain("## 本轮用户消息\n加一个按月筛选");
  });

  it("has neither the runtime contract nor any file body", () => {
    expect(context.system).not.toContain(RUNTIME_CONTRACT_PROMPT);
    expect(context.prompt).not.toContain(RUNTIME_CONTRACT_PROMPT);
    expect(context.prompt).not.toContain("app-body");
  });

  it("states whether the project has a version", () => {
    expect(context.prompt).toContain("还没有版本");
    const later = buildMikeContext({ plan, files, versionNumber: 3, turns: [], userMessage: "x" });
    expect(later.prompt).toContain("当前是 v3");
    expect(later.prompt).not.toContain("最近的对话");
  });

  it("copes with a project that has nothing yet", () => {
    const empty = buildMikeContext({ plan: null, files: {}, versionNumber: null, turns: [], userMessage: "做个番茄钟" });
    expect(empty.prompt).toContain("（还没有计划）");
    expect(empty.prompt).toContain("（还没有文件）");
  });
});

describe("buildAlexContext", () => {
  it("new project: contract, plan and task, and asks for all files", () => {
    const context = buildAlexContext({
      plan,
      files: {},
      turns: [],
      brief: "做一个简洁的记账本",
      userMessage: "做一个记账本",
    });
    expect(context.system).toContain("你是 Alex");
    expect(context.system).toContain(RUNTIME_CONTRACT_PROMPT);
    expect(context.prompt).toContain("R2 按月统计合计");
    expect(context.prompt).toContain("Mike 的安排：做一个简洁的记账本");
    expect(context.prompt).toContain("用户原话：做一个记账本");
    expect(context.prompt).toContain("请输出全部文件");
    expect(context.prompt).not.toContain("文件清单");
  });

  it("existing project: manifest, every file body and the recent turns", () => {
    const context = buildAlexContext({
      plan,
      files,
      turns: [{ user: "做一个记账本", outcome: "完成了 v1" }],
      brief: "把主色换成绿色",
      userMessage: "换成绿色",
      targetFiles: ["styles.css"],
    });
    expect(context.prompt).toContain("## 文件清单");
    expect(context.prompt).toContain('<file path="js/app.js">\nconsole.log(\'app-body\');\n\n</file>');
    expect(context.prompt).toContain('<file path="styles.css">');
    expect(context.prompt).toContain("结果：完成了 v1");
    expect(context.prompt).toContain("只输出需要改动的文件");
  });

  it("says so when some bodies are left out", () => {
    const large = { ...files, "js/big.js": "x".repeat(150_000) };
    const context = buildAlexContext({ plan, files: large, turns: [], brief: "b", userMessage: "u" });
    expect(context.prompt).toContain("部分文件全文");
    expect(context.prompt).toContain("- js/big.js（");
    expect(context.prompt).not.toContain("xxxxxxxxxx");
  });
});

describe("buildRepairContext", () => {
  const context = buildRepairContext({
    plan,
    files,
    issues: [
      { kind: "syntax", message: "语法错误：Unexpected token", file: "js/app.js", line: 12, col: 3 },
      { kind: "reference", message: "引用的文件不存在：js/missing.js", file: "index.html", line: 3 },
      { kind: "contract", message: "文件数量超过上限" },
    ],
  });

  it("has the contract, the plan, the manifest and the issues as file:line", () => {
    expect(context.system).toContain(RUNTIME_CONTRACT_PROMPT);
    expect(context.prompt).toContain("R1 可以添加一笔支出");
    expect(context.prompt).toContain("- styles.css（");
    expect(context.prompt).toContain("- js/app.js:12 语法错误：Unexpected token");
    expect(context.prompt).toContain("- index.html:3 引用的文件不存在：js/missing.js");
    expect(context.prompt).toContain("- 文件数量超过上限");
  });

  it("has only the bodies of the failing files and the entry file", () => {
    expect(context.prompt).toContain('<file path="js/app.js">');
    expect(context.prompt).toContain('<file path="index.html">');
    expect(context.prompt).not.toContain('<file path="styles.css">');
    expect(context.prompt).not.toContain("teal");
  });

  it("has no recent turns", () => {
    expect(context.prompt).not.toContain("最近的对话");
  });

  it("still works when the entry file itself is missing", () => {
    const missing = buildRepairContext({
      plan: null,
      files: { "js/app.js": "x" },
      issues: [{ kind: "contract", message: "缺少入口文件 index.html" }],
    });
    expect(missing.prompt).toContain("- 缺少入口文件 index.html");
    expect(missing.prompt).not.toContain("相关文件全文");
  });
});
