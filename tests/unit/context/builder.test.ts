import { describe, expect, it } from "vitest";

import type { ProjectPlan } from "@/lib/agents/schemas";
import {
  buildAlexContext,
  buildMikeContext,
  buildRepairContext,
  estimateTokens,
  formatRestoreNote,
  MAX_TURN_USER_CHARS,
  recentHistory,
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

const recentTurns = (...args: Parameters<typeof recentHistory>) => recentHistory(...args).turns;

describe("recentHistory: turns", () => {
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

  it("skips a run that was stopped or failed after Mike had replied", () => {
    const [stoppedUser, stoppedMike] = turn("r2", "增加休息计时", null);
    const [failedUser, failedMike] = turn("r3", "加一个统计图", null);
    const messages = [
      ...turn("r1", "第一轮", "v1"),
      stoppedUser,
      stoppedMike,
      message({ runId: "r2", role: "system", content: "已停止", data: { type: "notice", notice: "cancelled" } }),
      failedUser,
      failedMike,
      message({
        runId: "r3",
        role: "system",
        kind: "error",
        content: "模型出错",
        data: { type: "error", code: "llm_error", retryable: true, request: null },
      }),
    ];
    expect(recentHistory(messages, null)).toEqual({ turns: [{ user: "第一轮", outcome: "v1" }], restore: null });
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

function restoreCard(number: number, restoredFrom?: number): MessageDTO {
  return message({
    runId: null,
    role: "system",
    kind: "version",
    content: `恢复自 v${restoredFrom ?? 1}`,
    data: { type: "version", versionId: `v${number}`, number, source: "restore", ...(restoredFrom ? { restoredFrom } : {}) },
  });
}

describe("recentHistory: restores", () => {
  it("starts after the last restore and does not fill up from before it", () => {
    const messages = [
      ...turn("r1", "做一个番茄钟", "生成了番茄钟"),
      ...turn("r2", "把主色改成绿色", "主色改成了绿色"),
      ...turn("r3", "今日番茄数存在哪里？", null),
      restoreCard(3, 1),
      ...turn("r4", "增加休息计时", "增加了休息计时"),
    ];
    expect(recentHistory(messages, null)).toEqual({
      turns: [{ user: "增加休息计时", outcome: "增加了休息计时" }],
      restore: { restoredFrom: 1 },
    });
  });

  it("only has the note right after a restore", () => {
    const messages = [...turn("r1", "做一个番茄钟", "v1"), ...turn("r2", "改成绿色", "v2"), restoreCard(3, 1)];
    expect(recentHistory(messages, "r-current")).toEqual({ turns: [], restore: { restoredFrom: 1 } });
  });

  it("uses the last of several restores", () => {
    const messages = [
      ...turn("r1", "a", "v1"),
      restoreCard(2, 1),
      ...turn("r2", "b", "v3"),
      restoreCard(4, 3),
      ...turn("r3", "c", "v5"),
    ];
    expect(recentHistory(messages, null)).toEqual({ turns: [{ user: "c", outcome: "v5" }], restore: { restoredFrom: 3 } });
  });

  it("drops the note once three turns follow the restore", () => {
    const messages = [
      ...turn("r1", "改成绿色", "v2"),
      restoreCard(3, 1),
      ...["a", "b", "c"].flatMap((name) => turn(`r-${name}`, name, `did ${name}`)),
    ];
    expect(recentHistory(messages, null)).toEqual({
      turns: ["a", "b", "c"].map((name) => ({ user: name, outcome: `did ${name}` })),
      restore: null,
    });
  });

  it("does not count a stopped run after the restore", () => {
    const [stoppedUser, stoppedMike] = turn("r3", "被停止", null);
    const messages = [
      restoreCard(3, 1),
      ...turn("r1", "a", "v4"),
      ...turn("r2", "b", "v5"),
      stoppedUser,
      stoppedMike,
      message({ runId: "r3", role: "system", content: "已停止", data: { type: "notice", notice: "cancelled" } }),
    ];
    expect(recentHistory(messages, null).restore).toEqual({ restoredFrom: 1 });
  });

  it("an old card without the source number gets a note without it", () => {
    const history = recentHistory([...turn("r1", "改成绿色", "v2"), restoreCard(3)], null);
    expect(history.restore).toEqual({ restoredFrom: null });
    expect(formatRestoreNote({ restoredFrom: null })).toBe("用户恢复过旧版本，之前的修改已撤销。");
    expect(formatRestoreNote({ restoredFrom: 1 })).toBe("用户已恢复到 v1，v1 之后的修改已撤销。");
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

  it("puts the restore note first in the recent turns, also when no turn follows it", () => {
    const withTurn = buildMikeContext({
      plan,
      files,
      versionNumber: 4,
      turns: [{ user: "加一个按月筛选", outcome: "加了筛选" }],
      restore: { restoredFrom: 1 },
      userMessage: "x",
    });
    expect(withTurn.prompt).toContain(
      "## 最近的对话\n用户已恢复到 v1，v1 之后的修改已撤销。\n1. 用户：加一个按月筛选\n   结果：加了筛选",
    );
    const alone = buildMikeContext({ plan, files, versionNumber: 3, turns: [], restore: { restoredFrom: 1 }, userMessage: "x" });
    expect(alone.prompt).toContain("## 最近的对话\n用户已恢复到 v1，v1 之后的修改已撤销。\n\n## 本轮用户消息");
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
    expect(context.prompt).toContain("没有改动的文件不要输出");
    expect(context.prompt).toContain("可能要改的文件：styles.css");
  });

  it("tells Alex about a restore as well", () => {
    const context = buildAlexContext({
      plan,
      files,
      turns: [],
      restore: { restoredFrom: 2 },
      brief: "b",
      userMessage: "u",
    });
    expect(context.prompt).toContain("## 最近的对话\n用户已恢复到 v2，v2 之后的修改已撤销。");
  });

  it("lists only target files that exist", () => {
    const context = buildAlexContext({
      plan,
      files,
      turns: [],
      brief: "b",
      userMessage: "u",
      targetFiles: ["js/gone.js"],
    });
    expect(context.prompt).not.toContain("可能要改的文件");
  });

  it("over budget: the target files, the entry file and what it loads, the rest by name only", () => {
    const project = {
      "index.html": '<!doctype html>\n<link rel="stylesheet" href="styles.css">\n<script src="js/a.js"></script>\n<script src="js/target.js"></script>\n',
      "styles.css": "body { color: teal; }\n",
      // 20k, 10k and 20k estimated tokens: all three do not fit in 40k.
      "js/target.js": `/* TARGET */${"t".repeat(60_000)}`,
      "js/a.js": `/* A */${"a".repeat(30_000)}`,
      "js/other.js": `/* OTHER */${"o".repeat(60_000)}`,
    };
    const context = buildAlexContext({
      plan,
      files: project,
      turns: [],
      brief: "改一下 target",
      userMessage: "u",
      targetFiles: ["js/target.js"],
    });
    expect(context.prompt).toContain("部分文件全文");
    for (const marker of ["/* TARGET */", "/* A */", "color: teal", "<!doctype html>"]) {
      expect(context.prompt).toContain(marker);
    }
    expect(context.prompt).not.toContain("/* OTHER */");
    expect(context.prompt).toContain("- js/other.js（");
    // Target first, in the order of SPEC §5.4.
    expect(context.prompt.indexOf('<file path="js/target.js">')).toBeLessThan(
      context.prompt.indexOf('<file path="index.html">'),
    );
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

  it("names runtime issues as such and carries the user's note", () => {
    const runtime = buildRepairContext({
      plan,
      files,
      issues: [{ kind: "runtime", message: "boom", file: "js/app.js", line: 1 }],
      origin: "runtime",
      userMessage: "点按钮时报错",
    });
    expect(runtime.prompt).toContain("## 需要修复的问题（预览运行时报出的错误");
    expect(runtime.prompt).toContain("用户补充：点按钮时报错");
    expect(context.prompt).toContain("## 需要修复的问题（自检发现）");
    expect(context.prompt).not.toContain("用户补充");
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
