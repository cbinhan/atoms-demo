import { describe, expect, it, vi } from "vitest";

import { fixRequestText } from "@/lib/agents/fix-request";
import { ESTIMATED_CHARS_PER_TOKEN } from "@/lib/agents/turn";
import {
  executeRun,
  NO_VERSION_TO_FIX_TEXT,
  STOPPED_TEXT,
  type RunOutcome,
} from "@/lib/agents/orchestrator";
import type { ProjectPlan, RunRequest } from "@/lib/agents/schemas";
import { createMockLlm, MOCK_KEYWORDS } from "@/lib/llm/mock";
import { MOCK_APP_FILES, MOCK_APP_JS_RUNTIME_ERROR } from "@/lib/llm/mock-app";
import { LlmError, type Llm } from "@/lib/llm/types";
import { MAX_FILES } from "@/lib/runtime/contract";
import { restoreVersion } from "@/lib/versions";
import { staticCheck } from "@/lib/runtime/static-check";
import type { ActivityStep, MessageDTO, ProjectDTO, RunEvent } from "@/lib/sse/events";

import { FakeRepo } from "../../helpers/fake-repo";
import { ALEX_USAGE, alexReply, MIKE_USAGE, scriptedLlm } from "../../helpers/scripted-llm";

const RUN_ID = "run-1";

const GOOD_INDEX = '<!doctype html>\n<html><body><p id="out"></p><script src="js/app.js"></script></body></html>';
const GOOD_APP = 'document.getElementById("out").textContent = "hi";';
const BAD_APP = 'document.getElementById("out".textContent = ;';
const GOOD_FILES = { "index.html": GOOD_INDEX, "js/app.js": GOOD_APP };

/** Tokens the run records for text whose usage the model never reported. */
const estimated = (text: string) => Math.ceil(text.length / ESTIMATED_CHARS_PER_TOKEN);

type Launched = {
  repo: FakeRepo;
  project: ProjectDTO;
  events: RunEvent[];
  logs: string[];
  controller: AbortController;
  /** Settles when the run is over. */
  done: Promise<RunOutcome>;
};

type Harness = Omit<Launched, "done"> & { outcome: RunOutcome };

type Options = {
  llm: Llm;
  repo?: FakeRepo;
  project?: ProjectDTO;
  message?: string;
  request?: RunRequest;
  controller?: AbortController;
  onEvent?: (event: RunEvent, controller: AbortController) => void;
  /** Milliseconds from the start of the run to the soft timeout. */
  deadlineIn?: number;
  runId?: string;
  /** Where the run's clock starts; runs in sequence need increasing ones. */
  clockStart?: string;
};

/** Starts a run and returns at once, so a test can act while it is going on. */
async function launch(options: Options): Promise<Launched> {
  const repo = options.repo ?? new FakeRepo();
  const project = options.project ?? repo.seedProject();
  const controller = options.controller ?? new AbortController();
  const request: RunRequest = options.request ?? {
    trigger: "message",
    message: options.message ?? "做一个记账本",
  };
  const runId = options.runId ?? RUN_ID;

  // A clock that moves 10 ms every time it is read.
  let time = Date.parse(options.clockStart ?? "2026-06-01T08:00:00.000Z");
  const now = () => (time += 10);
  let ids = 0;

  const started = await repo.startRun({
    runId,
    projectId: project.id,
    ownerId: "owner-1",
    ipHash: "hash",
    quota: null,
    trigger: request.trigger,
    // As the route does: a fix request is shown as a message written from its issues.
    userMessage: {
      id: `user-${runId}`,
      projectId: project.id,
      runId,
      role: "user",
      agent: null,
      kind: "text",
      content:
        request.trigger === "message" ? request.message : fixRequestText(request.issues, request.message),
      data: null,
      steps: null,
      meta: null,
      createdAt: new Date(now()),
    },
    now: new Date(time),
  });
  if (!started.ok) throw new Error("test setup: project is busy");

  const events: RunEvent[] = [];
  const logs: string[] = [];
  const startedAt = time;
  const done = executeRun(
    { runId, project, request, userMessage: started.userMessage },
    {
      llm: options.llm,
      repo,
      signal: controller.signal,
      emit: (event) => {
        events.push(event);
        options.onEvent?.(event, controller);
      },
      // Unique across runs, so that runs in sequence can share a repo.
      newId: () => `${runId}-id-${++ids}`,
      now,
      deadline: options.deadlineIn === undefined ? undefined : startedAt + options.deadlineIn,
      log: (line) => logs.push(line),
    },
  );
  return { repo, project, events, logs, controller, done };
}

async function run(options: Options): Promise<Harness> {
  const { done, ...launched } = await launch(options);
  return { ...launched, outcome: await done };
}

/** Lets pending promise callbacks run, without letting any timer fire. */
async function settleMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** How many files Alex has begun to write, over all rounds. */
const filesBegun = (events: RunEvent[]) =>
  events.filter(
    (e) => e.type === "agent.step" && e.step.kind === "write_file" && e.step.status === "running",
  ).length;

/** A promise a test resolves by hand. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const nextRun = (repo: FakeRepo, runId: string) =>
  repo.startRun({
    runId,
    projectId: "project-1",
    ownerId: "owner-1",
    ipHash: "hash",
    quota: null,
    trigger: "message",
    userMessage: null,
    now: new Date(Date.parse("2026-06-01T08:00:30.000Z")),
  });

const types = (events: RunEvent[]) => events.map((event) => event.type);
const indexOf = (events: RunEvent[], match: (event: RunEvent) => boolean) => events.findIndex(match);

function completed(events: RunEvent[], agent: "mike" | "alex"): MessageDTO | undefined {
  for (const event of events) {
    if (event.type === "agent.completed" && event.message.agent === agent) return event.message;
  }
  return undefined;
}

function stepsOf(message: MessageDTO | undefined): Array<Pick<ActivityStep, "kind" | "status">> {
  return (message?.steps ?? []).map(({ kind, status }) => ({ kind, status }));
}

const instantMock = () => createMockLlm({ chunkDelayMs: null, planDelayMs: 0 });
const timeoutReason = () => new DOMException("The operation timed out.", "TimeoutError");

describe("executeRun: create", () => {
  it("goes Mike → Alex → check → version → completed", async () => {
    const { events, outcome } = await run({ llm: instantMock() });
    expect(outcome.status).toBe("succeeded");

    expect(types(events).slice(0, 3)).toEqual(["run.started", "message.created", "agent.started"]);
    expect(events.at(-1)).toMatchObject({ type: "run.completed", runId: RUN_ID, versionId: outcome.versionId });

    const mikeDone = indexOf(events, (e) => e.type === "agent.completed" && e.message.agent === "mike");
    const alexStart = indexOf(events, (e) => e.type === "agent.started" && e.agent === "alex");
    const firstFile = indexOf(events, (e) => e.type === "file.delta");
    const check = indexOf(events, (e) => e.type === "agent.step" && e.step.kind === "check");
    const alexDone = indexOf(events, (e) => e.type === "agent.completed" && e.message.agent === "alex");
    const version = indexOf(events, (e) => e.type === "version.created");
    const order = [0, mikeDone, alexStart, firstFile, check, alexDone, version, events.length - 1];
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("streams each file in chunks that add up to the completed content", async () => {
    const { events } = await run({ llm: instantMock() });
    const streamed: Record<string, string> = {};
    const finished: Record<string, string> = {};
    for (const event of events) {
      if (event.type === "file.delta") streamed[event.path] = (streamed[event.path] ?? "") + event.chunk;
      if (event.type === "file.completed") finished[event.path] = event.content;
    }
    expect(finished).toEqual(MOCK_APP_FILES);
    expect(streamed).toEqual(MOCK_APP_FILES);
  });

  it("stores the messages, the version, the plan and the run", async () => {
    const { repo, project, events, outcome } = await run({ llm: instantMock() });

    const stored = await repo.listMessages(project.id);
    expect(stored.map((m) => [m.role, m.agent, m.kind])).toEqual([
      ["user", null, "text"],
      ["agent", "mike", "plan"],
      ["agent", "alex", "code"],
      ["system", null, "version"],
    ]);
    const stamps = stored.map((m) => Date.parse(m.createdAt));
    expect(stamps.every((stamp, i) => i === 0 || stamp > stamps[i - 1])).toBe(true);
    expect(stored.every((m) => m.runId === RUN_ID)).toBe(true);

    // What the client was sent is what was stored.
    expect(completed(events, "mike")).toEqual(stored[1]);
    expect(completed(events, "alex")).toEqual(stored[2]);

    const saved = repo.projects.get(project.id);
    expect(saved?.title).toBe("记账本");
    expect(saved?.icon).toBe("💰");
    expect(saved?.currentVersionId).toBe(outcome.versionId);
    expect(saved?.plan?.requirements.map((r) => r.id)).toEqual(["R1", "R2", "R3", "R4", "R5"]);
    expect(saved?.plan?.files.map((f) => f.path)).toEqual(Object.keys(MOCK_APP_FILES));
    expect(saved?.plan?.files.every((f) => f.purpose !== "")).toBe(true);

    const version = repo.versions.get(outcome.versionId ?? "");
    expect(version?.files).toEqual(MOCK_APP_FILES);
    expect(version?.version).toMatchObject({ number: 1, source: "generate", issues: null });
    expect(staticCheck(version?.files ?? {}).ok).toBe(true);

    expect(repo.runs.get(RUN_ID)).toMatchObject({ status: "succeeded", versionId: outcome.versionId });
    expect(repo.runs.get(RUN_ID)?.tokensOut).toBeGreaterThan(0);
    expect(outcome.tokensIn).toBe(repo.runs.get(RUN_ID)?.tokensIn);
  });

  it("gives Mike a plan card and Alex steps, meta and the version", async () => {
    const { events, outcome } = await run({ llm: instantMock() });

    const mike = completed(events, "mike");
    expect(mike?.data).toMatchObject({ type: "plan", title: "记账本", icon: "💰" });
    expect(mike?.content).toContain("Alex");
    expect(stepsOf(mike)).toEqual([{ kind: "plan", status: "done" }]);
    expect(mike?.meta).toMatchObject({ model: "mock/mike" });

    const alex = completed(events, "alex");
    expect(stepsOf(alex)).toEqual([
      { kind: "write_file", status: "done" },
      { kind: "write_file", status: "done" },
      { kind: "write_file", status: "done" },
      { kind: "write_file", status: "done" },
      { kind: "check", status: "done" },
    ]);
    expect(alex?.steps?.map((s) => s.label).slice(0, 4)).toEqual(
      Object.keys(MOCK_APP_FILES).map((path) => `写入 ${path}`),
    );
    expect(new Set(alex?.steps?.map((s) => s.id)).size).toBe(5);
    expect(alex?.data).toMatchObject({ type: "code", versionId: outcome.versionId, versionNumber: 1, issues: [] });
    expect(alex?.meta?.model).toBe("mock/alex");
    expect(alex?.meta?.durationMs).toBeGreaterThan(0);
    expect(alex?.meta?.tokensIn).toBeGreaterThan(0);
    expect(alex?.meta?.tokensOut).toBeGreaterThan(0);
    // Intro and summary, never code.
    expect(alex?.content).toContain("记账本");
    expect(alex?.content).not.toContain("<file");
    expect(alex?.content).not.toContain("function");
  });

  it("announces the project's new title before Alex starts and the version afterwards", async () => {
    const { events, outcome } = await run({ llm: instantMock() });
    const updates = events.filter((e) => e.type === "project.updated");
    expect(updates[0].project).toMatchObject({ title: "记账本", icon: "💰" });
    // The plan only arrives with the version (SPEC §5.3).
    expect(updates[0].project).not.toHaveProperty("plan");
    expect(updates.at(-1)?.project.currentVersionId).toBe(outcome.versionId);
    expect(updates.at(-1)?.project.plan?.requirements).toHaveLength(5);

    const created = events.find((e) => e.type === "version.created");
    expect(created?.files).toEqual(MOCK_APP_FILES);
    const card = events.filter((e) => e.type === "message.created").at(-1);
    expect(card?.message).toMatchObject({ kind: "version", data: { type: "version", number: 1 } });
  });

  it("gives Mike the user's message but no history, and Alex the brief and the user's words", async () => {
    const llm = scriptedLlm({ alex: [{ text: alexReply(GOOD_FILES) }] });
    await run({ llm, message: "做一个打招呼的页面" });
    const [mikeCall, alexCall] = llm.calls;
    expect(mikeCall.prompt).toContain("## 本轮用户消息\n做一个打招呼的页面");
    expect(mikeCall.prompt).toContain("还没有版本");
    expect(mikeCall.prompt).not.toContain("最近的对话");
    expect(mikeCall.userMessage).toBe("做一个打招呼的页面");
    expect(alexCall.purpose).toBe("write");
    expect(alexCall.prompt).toContain("Mike 的安排：做一个最简单的页面。");
    expect(alexCall.prompt).toContain("用户原话：做一个打招呼的页面");
    expect(alexCall.prompt).toContain("R1 显示一行文字");
  });

  it("writes one structured log line", async () => {
    const { logs, outcome } = await run({ llm: instantMock() });
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0])).toMatchObject({
      event: "run",
      runId: RUN_ID,
      projectId: "project-1",
      status: "succeeded",
      tokensIn: outcome.tokensIn,
      tokensOut: outcome.tokensOut,
      models: ["mock/mike", "mock/alex"],
    });
    expect(JSON.parse(logs[0]).durationMs).toBeGreaterThan(0);
  });
});

describe("executeRun: question and intent", () => {
  it("a question on a project with a version produces no version", async () => {
    const repo = new FakeRepo();
    const seeded = repo.seedProject({ title: "记账本" });
    repo.seedVersion(seeded.id, MOCK_APP_FILES);
    const project = (await repo.getProjectForOwner(seeded.id, "owner-1")) as ProjectDTO;

    const { events, outcome } = await run({
      llm: instantMock(),
      repo,
      project,
      message: `${MOCK_KEYWORDS.question} 数据存在哪里？`,
    });

    expect(outcome).toMatchObject({ status: "succeeded", versionId: undefined });
    expect(types(events)).not.toContain("version.created");
    expect(events.some((e) => e.type === "agent.started" && e.agent === "alex")).toBe(false);
    expect(events.at(-1)).toEqual({ type: "run.completed", runId: RUN_ID });

    const mike = completed(events, "mike");
    expect(mike).toMatchObject({ kind: "text", data: null });
    expect(mike?.content).toContain("本地存储");
    expect(repo.versions.size).toBe(1);
    expect(repo.projects.get(project.id)?.title).toBe("记账本");
    expect(repo.runs.get(RUN_ID)).toMatchObject({ status: "succeeded", versionId: null });
    expect(repo.runs.get(RUN_ID)?.tokensIn).toBeGreaterThan(0);
  });

  it("a project without a version is always created, even if Mike calls it a question", async () => {
    const { repo, events, outcome } = await run({
      llm: instantMock(),
      message: `${MOCK_KEYWORDS.question} 你能做什么？`,
    });
    expect(outcome.status).toBe("succeeded");
    expect(outcome.versionId).toBeDefined();
    const mike = completed(events, "mike");
    expect(mike?.kind).toBe("plan");
    // No title or requirements came with the "question": fall back to what there is.
    expect(repo.projects.get("project-1")?.title).toBe("临时标题");
    expect(repo.projects.get("project-1")?.plan?.requirements).toHaveLength(1);
  });

  it("a second 'create' on a project with a version is carried out as an edit", async () => {
    const { repo, project } = await projectWithVersion();
    const llm = scriptedLlm({
      mike: { intent: "create", title: "新标题", icon: "🆕" },
      alex: [{ text: alexReply({ "js/app.js": GREEN_APP }) }],
    });

    const { events, outcome } = await run({ llm, repo, project, message: "把文字改成绿色" });

    expect(outcome.status).toBe("succeeded");
    expect(llm.calls[0].prompt).toContain("当前是 v1");
    expect(completed(events, "mike")).toMatchObject({ kind: "text", data: null });
    expect(events.some((e) => e.type === "project.updated" && e.project.title !== undefined)).toBe(false);
    expect(repo.projects.get(project.id)).toMatchObject({ title: "原来的标题", icon: null });
    expect(repo.versions.get(outcome.versionId ?? "")?.version).toMatchObject({ number: 2, source: "edit" });
  });
});

/** Text that is green: what the edit tests ask Alex for. */
const GREEN_APP = 'var out = document.getElementById("out");\nout.textContent = "hi";\nout.style.color = "green";';

const SEED_PLAN: ProjectPlan = {
  requirements: [
    { id: "R1", text: "显示一行文字" },
    { id: "R2", text: "文字居中" },
  ],
  files: [
    { path: "index.html", purpose: "页面" },
    { path: "js/app.js", purpose: "逻辑" },
  ],
};

/** A project that already has v1 and a plan, as after its first generation. */
async function projectWithVersion(files: Record<string, string> = GOOD_FILES) {
  const repo = new FakeRepo();
  const seeded = repo.seedProject({ title: "原来的标题" });
  repo.seedVersion(seeded.id, files, 1, undefined, SEED_PLAN);
  const project = (await repo.getProjectForOwner(seeded.id, "owner-1")) as ProjectDTO;
  return { repo, project };
}

const EDIT_DECISION = {
  intent: "edit",
  reply: "好的，我让 Alex 把文字改成绿色。",
  brief: "把页面上的文字改成绿色，其他保持不变。",
  title: null,
  icon: null,
  files: null,
  requirements: ["文字是绿色的", "显示一行文字"],
  targetFiles: ["js/app.js", "js/missing.js"],
} as const;

describe("executeRun: edit", () => {
  it("Mike decides, Alex changes only what is needed, and the result is the next version", async () => {
    const { repo, project } = await projectWithVersion();
    const llm = scriptedLlm({
      mike: { ...EDIT_DECISION, requirements: [...EDIT_DECISION.requirements], targetFiles: [...EDIT_DECISION.targetFiles] },
      alex: [{ text: alexReply({ "js/app.js": GREEN_APP }, { summary: "文字改成了绿色。" }) }],
    });

    const { events, outcome } = await run({ llm, repo, project, message: "把文字改成绿色" });
    expect(outcome.status).toBe("succeeded");

    // Mike, then one write by Alex.
    expect(llm.calls.map((call) => call.purpose)).toEqual(["plan", "write"]);
    const mike = completed(events, "mike");
    expect(mike).toMatchObject({ kind: "text", data: null });
    expect(mike?.content).toContain("绿色");

    // Alex works on the current files, to the merged plan.
    const alexCall = llm.calls[1];
    expect(alexCall.prompt).toContain('<file path="index.html">');
    expect(alexCall.prompt).toContain('<file path="js/app.js">');
    expect(alexCall.prompt).toContain("R3 文字是绿色的");
    expect(alexCall.prompt).toContain("可能要改的文件：js/app.js\n");
    expect(alexCall.prompt).toContain("没有改动的文件不要输出");
    expect(alexCall.prompt).toContain("Mike 的安排：把页面上的文字改成绿色，其他保持不变。");
    expect(alexCall.prompt).toContain("用户原话：把文字改成绿色");

    // Only the changed file was written; the others are carried over.
    const version = repo.versions.get(outcome.versionId ?? "");
    expect(version?.files).toEqual({ ...GOOD_FILES, "js/app.js": GREEN_APP });
    expect(version?.version).toMatchObject({ number: 2, source: "edit", summary: "文字改成了绿色。", issues: null });
    expect(events.filter((e) => e.type === "file.completed").map((e) => e.type === "file.completed" && e.path)).toEqual([
      "js/app.js",
    ]);

    const saved = repo.projects.get(project.id);
    expect(saved?.currentVersionId).toBe(outcome.versionId);
    expect(saved?.title).toBe("原来的标题");
    expect(saved?.plan?.requirements).toEqual([...SEED_PLAN.requirements, { id: "R3", text: "文字是绿色的" }]);
    expect(saved?.plan?.files).toEqual(SEED_PLAN.files);

    const stored = await repo.listMessages(project.id);
    expect(stored.map((m) => [m.role, m.agent, m.kind])).toEqual([
      ["user", null, "text"],
      ["agent", "mike", "text"],
      ["agent", "alex", "code"],
      ["system", null, "version"],
    ]);
    expect(stored[3].data).toMatchObject({ type: "version", number: 2, source: "edit" });
    expect(stored[2].data).toMatchObject({ type: "code", versionNumber: 2, summary: "文字改成了绿色。" });
  });

  it("an edit without a brief hands Alex the user's words", async () => {
    const { repo, project } = await projectWithVersion();
    const llm = scriptedLlm({
      mike: { ...EDIT_DECISION, brief: "", requirements: [], targetFiles: null },
      alex: [{ text: alexReply({ "js/app.js": GREEN_APP }) }],
    });
    await run({ llm, repo, project, message: "把文字改成绿色" });
    expect(llm.calls[1].prompt).toContain("Mike 的安排：把文字改成绿色");
    expect(llm.calls[1].prompt).not.toContain("可能要改的文件");
  });

  it("an edit without a summary gets a generic one", async () => {
    const { repo, project } = await projectWithVersion();
    const llm = scriptedLlm({ mike: { ...EDIT_DECISION, requirements: [], targetFiles: null }, alex: [{ text: alexReply({ "js/app.js": GREEN_APP }, { summary: null }) }] });
    const { outcome } = await run({ llm, repo, project, message: "把文字改成绿色" });
    expect(repo.versions.get(outcome.versionId ?? "")?.version.summary).toBe("按要求修改了应用。");
  });

  it("a failed edit leaves the plan and the current version as they were", async () => {
    const { repo, project } = await projectWithVersion();
    const llm = scriptedLlm({
      mike: { ...EDIT_DECISION, requirements: [...EDIT_DECISION.requirements], targetFiles: null },
      alex: [{ text: alexReply({ "js/app.js": GREEN_APP }), fail: new LlmError("模型服务暂时不可用", { retryable: true }) }],
    });
    const { outcome } = await run({ llm, repo, project, message: "把文字改成绿色" });

    expect(outcome.status).toBe("failed");
    expect(repo.versions.size).toBe(1);
    expect(repo.projects.get(project.id)?.currentVersionId).toBe(project.currentVersionId);
    expect(repo.projects.get(project.id)?.plan).toEqual(SEED_PLAN);
  });

  it("a stopped edit leaves the plan as it was, although Mike had replied", async () => {
    const { repo, project } = await projectWithVersion();
    const llm = scriptedLlm({
      mike: { ...EDIT_DECISION, requirements: ["专注结束后自动休息"], targetFiles: null },
      alex: [{ text: alexReply({ "js/app.js": GREEN_APP }) }],
    });
    const { outcome } = await run({
      llm,
      repo,
      project,
      message: "增加休息计时",
      onEvent: (event, controller) => {
        if (event.type === "file.completed") controller.abort();
      },
    });

    expect(outcome.status).toBe("cancelled");
    expect(repo.projects.get(project.id)?.plan).toEqual(SEED_PLAN);
    expect((await repo.listMessages(project.id)).some((m) => m.agent === "mike")).toBe(true);
  });

  it("the earlier turns reach Alex as well as Mike", async () => {
    const { repo, project } = await projectWithVersion();
    const first = scriptedLlm({
      mike: { ...EDIT_DECISION, requirements: [], targetFiles: null },
      alex: [{ text: alexReply({ "js/app.js": GREEN_APP }, { summary: "文字改成了绿色。" }) }],
    });
    await run({ llm: first, repo, project, message: "把文字改成绿色", runId: "run-a" });

    const current = (await repo.getProjectForOwner(project.id, "owner-1")) as ProjectDTO;
    const second = scriptedLlm({
      mike: { ...EDIT_DECISION, requirements: [], targetFiles: null },
      alex: [{ text: alexReply({ "js/app.js": GOOD_APP }) }],
    });
    const { outcome } = await run({ llm: second, repo, project: current, message: "还是改回去吧", runId: "run-b" });

    expect(second.calls[0].prompt).toContain("当前是 v2");
    expect(second.calls[1].prompt).toContain("1. 用户：把文字改成绿色\n   结果：文字改成了绿色。");
    expect(repo.versions.get(outcome.versionId ?? "")?.version.number).toBe(3);
  });
});

describe("executeRun: after a restore (regression, 2026-12-04)", () => {
  // In the online acceptance run, v2 made the app green, a restore went back
  // to v1, and a later, unrelated edit made it green again: the plan still
  // held v2's requirement and Alex added it back.
  const INDEX = '<!doctype html>\n<html><head><link rel="stylesheet" href="css/style.css"></head><body><p id="out"></p><script src="js/app.js"></script></body></html>';
  const RED = ":root { --primary: #ef4444; }";
  const GREEN = ":root { --primary: #22c55e; }";
  const BROKEN_APP = `window.__selfTest.run();\n${GOOD_APP}`;
  const BREAK = "专注结束后自动开始 5 分钟休息";

  const edit = (requirements: string[], brief: string) =>
    ({ ...EDIT_DECISION, requirements, brief, targetFiles: null }) as const;

  /** Runs in sequence, each a minute after the one before. */
  function session() {
    const repo = new FakeRepo();
    repo.seedProject();
    let minute = 0;
    const at = () => new Date(Date.parse("2026-12-04T08:00:00.000Z") + ++minute * 60_000).toISOString();
    const current = () => repo.projects.get("project-1") as ProjectDTO;
    return {
      repo,
      current,
      send: (llm: Llm, options: Omit<Options, "llm" | "repo" | "project" | "runId" | "clockStart"> = {}) =>
        run({ llm, repo, project: current(), runId: `run-${minute + 1}`, clockStart: at(), ...options }),
      restore: async (number: number) => {
        const target = [...repo.versions.values()].find(({ version }) => version.number === number);
        const outcome = await restoreVersion(repo, {
          project: current(),
          versionId: target?.version.id ?? "",
          now: new Date(at()),
          newId: () => `restore-${minute}`,
        });
        if (!outcome.ok) throw new Error(outcome.message);
      },
    };
  }

  /** v1 red, v2 green with a requirement for it, a question, then a restore to v1 (v3). */
  async function greenThenRestored() {
    const s = session();
    await s.send(
      scriptedLlm({
        mike: {
          title: "番茄钟",
          requirements: ["可以设置专注时长", "统计今天完成的番茄数"],
          files: [
            { path: "index.html", purpose: "页面" },
            { path: "css/style.css", purpose: "样式" },
            { path: "js/app.js", purpose: "逻辑" },
          ],
        },
        alex: [{ text: alexReply({ "index.html": INDEX, "css/style.css": RED, "js/app.js": GOOD_APP }) }],
      }),
      { message: "做一个番茄钟" },
    );
    await s.send(
      scriptedLlm({
        mike: edit(["主色改为绿色"], "把主色改成绿色"),
        alex: [{ text: alexReply({ "css/style.css": GREEN }, { summary: "主色改成了绿色。" }) }],
      }),
      { message: "把主色改成绿色" },
    );
    await s.send(
      scriptedLlm({ mike: { intent: "question", reply: "存在浏览器里。", brief: "", requirements: [], files: null } }),
      { message: "今日番茄数存在哪里？" },
    );
    expect(s.current().plan?.requirements.map((r) => r.text)).toContain("主色改为绿色");
    await s.restore(1);
    return s;
  }

  it("the restore undoes the plan, and the next edit sees neither the undone requirement nor its turn", async () => {
    const s = await greenThenRestored();
    expect(s.current().plan?.requirements.map((r) => r.text)).toEqual(["可以设置专注时长", "统计今天完成的番茄数"]);

    const llm = scriptedLlm({
      mike: edit([BREAK], "增加休息计时"),
      alex: [{ text: alexReply({ "js/app.js": `${GOOD_APP}\n// break` }, { summary: "增加了休息计时。" }) }],
    });
    const { outcome } = await s.send(llm, { message: "增加休息计时" });

    const [mikeCall, alexCall] = llm.calls;
    for (const call of [mikeCall, alexCall]) {
      expect(call.prompt).not.toContain("绿色");
      expect(call.prompt).not.toContain("今日番茄数存在哪里");
      expect(call.prompt).toContain("## 最近的对话\n用户已恢复到 v1，v1 之后的修改已撤销。\n\n");
    }
    const stored = s.repo.versions.get(outcome.versionId ?? "");
    expect(stored?.version.number).toBe(4);
    expect(stored?.plan?.requirements.map((r) => r.text)).toEqual(["可以设置专注时长", "统计今天完成的番茄数", BREAK]);
    expect(s.current().plan).toEqual(stored?.plan);
    expect(stored?.files["css/style.css"]).toBe(RED);
  });

  it("replays the acceptance session: error, fix, a stopped edit, and the same edit again", async () => {
    const s = await greenThenRestored();
    await s.send(
      scriptedLlm({
        mike: edit([], "在主脚本第一行加 window.__selfTest.run();，其他不改"),
        alex: [{ text: alexReply({ "js/app.js": BROKEN_APP }, { summary: "在 js/app.js 第一行加了自测调用。" }) }],
      }),
      { message: "为了测试错误修复功能，请在主脚本文件的第一行加上 window.__selfTest.run();" },
    );
    await s.send(scriptedLlm({ alex: [{ text: alexReply({ "js/app.js": GOOD_APP }, { summary: "去掉了自测调用。" }) }] }), {
      request: {
        trigger: "fix",
        issues: [{ kind: "runtime", message: "Uncaught TypeError: (reading 'run')", file: "js/app.js", line: 1 }],
      },
    });
    const stopped = await s.send(
      scriptedLlm({ mike: edit([BREAK], "增加休息计时"), alex: [{ text: alexReply({ "js/app.js": GOOD_APP }) }] }),
      {
        message: "增加休息计时",
        onEvent: (event, controller) => {
          if (event.type === "file.completed") controller.abort();
        },
      },
    );
    expect(stopped.outcome.status).toBe("cancelled");
    expect(s.current().plan?.requirements.map((r) => r.text)).not.toContain(BREAK);

    const llm = scriptedLlm({
      mike: edit([BREAK], "增加休息计时"),
      alex: [{ text: alexReply({ "js/app.js": `${GOOD_APP}\n// break` }, { summary: "增加了休息计时。" }) }],
    });
    const { outcome } = await s.send(llm, { message: "增加休息计时" });

    const [mikeCall, alexCall] = llm.calls;
    for (const call of [mikeCall, alexCall]) {
      expect(call.prompt).not.toContain("绿色");
      // Two turns since the restore: the error and the fix. The stopped run is not one.
      expect(call.prompt).toContain("用户已恢复到 v1，v1 之后的修改已撤销。\n1. 用户：为了测试错误修复功能");
      expect(call.prompt).toContain("2. 用户：请修复以下 1 个问题");
      expect(call.prompt).not.toContain("3. 用户：");
      expect(call.prompt).not.toContain("没有改动代码");
    }
    const stored = s.repo.versions.get(outcome.versionId ?? "");
    expect(stored?.version.number).toBe(6);
    expect(stored?.plan?.requirements.map((r) => r.text)).not.toContain("主色改为绿色");
  });
});

const RUNTIME_ISSUE = {
  kind: "runtime",
  message: "Uncaught TypeError: Cannot read properties of undefined (reading 'track')",
  file: "js/app.js",
  line: 2,
} as const;

describe("executeRun: fix", () => {
  it("skips Mike, gives Alex the issues with the failing file and the entry file, and stores a fix version", async () => {
    const { repo, project } = await projectWithVersion({ ...GOOD_FILES, "notes.md": "# notes" });
    const llm = scriptedLlm({ alex: [{ text: alexReply({ "js/app.js": GOOD_APP }, { summary: "去掉了不存在的调用。" }) }] });
    const request: RunRequest = { trigger: "fix", issues: [RUNTIME_ISSUE] };

    const { events, outcome } = await run({ llm, repo, project, request });
    expect(outcome.status).toBe("succeeded");

    // No Mike at all.
    expect(llm.calls.map((call) => call.purpose)).toEqual(["repair"]);
    expect(events.some((e) => e.type === "agent.started" && e.agent === "mike")).toBe(false);

    const [fix] = llm.calls;
    expect(fix.prompt).toContain("预览运行时报出的错误");
    expect(fix.prompt).toContain(`- js/app.js:2 ${RUNTIME_ISSUE.message}`);
    expect(fix.prompt).toContain('<file path="js/app.js">');
    expect(fix.prompt).toContain('<file path="index.html">');
    expect(fix.prompt).not.toContain('<file path="notes.md">');
    expect(fix.prompt).not.toContain("最近的对话");
    expect(fix.userMessage).toBe(fixRequestText([RUNTIME_ISSUE]));

    const alex = completed(events, "alex");
    expect(stepsOf(alex)).toEqual([
      { kind: "fix", status: "done" },
      { kind: "write_file", status: "done" },
      { kind: "check", status: "done" },
    ]);
    expect(alex?.steps?.[0].label).toBe("修复 1 个问题");

    const version = repo.versions.get(outcome.versionId ?? "");
    expect(version?.version).toMatchObject({ number: 2, source: "fix", summary: "去掉了不存在的调用。" });
    expect(version?.files["notes.md"]).toBe("# notes");
    expect(repo.projects.get(project.id)?.plan).toEqual({
      ...SEED_PLAN,
      files: [...SEED_PLAN.files, { path: "notes.md", purpose: "" }],
    });

    const stored = await repo.listMessages(project.id);
    expect(stored.map((m) => [m.role, m.agent, m.kind])).toEqual([
      ["user", null, "text"],
      ["agent", "alex", "code"],
      ["system", null, "version"],
    ]);
    expect(stored[0].content).toBe(`请修复以下 1 个问题：\n- js/app.js:2 ${RUNTIME_ISSUE.message}`);
    expect(stored[2].data).toMatchObject({ type: "version", source: "fix" });
  });

  it("with the mock, a version broken by [mock:runtime-error] comes back working", async () => {
    const { repo, project } = await projectWithVersion({ ...MOCK_APP_FILES, "js/app.js": MOCK_APP_JS_RUNTIME_ERROR });
    const { outcome } = await run({
      llm: instantMock(),
      repo,
      project,
      request: { trigger: "fix", issues: [{ ...RUNTIME_ISSUE, line: 5 }] },
    });
    expect(outcome.status).toBe("succeeded");
    expect(repo.versions.get(outcome.versionId ?? "")?.files).toEqual(MOCK_APP_FILES);
  });

  it("a user's note travels with the issues", async () => {
    const { repo, project } = await projectWithVersion();
    const llm = scriptedLlm({ alex: [{ text: alexReply({ "js/app.js": GOOD_APP }) }] });
    await run({ llm, repo, project, request: { trigger: "fix", issues: [RUNTIME_ISSUE], message: "点按钮也会报错" } });
    expect(llm.calls[0].prompt).toContain("用户补充：点按钮也会报错");
    expect((await repo.listMessages(project.id))[0].content.split("\n")[0]).toBe("点按钮也会报错");
  });

  it("a failed fix can be retried with the same request", async () => {
    const { repo, project } = await projectWithVersion();
    const llm = scriptedLlm({ alex: [{ text: "", fail: new LlmError("模型服务暂时不可用", { retryable: true }) }] });
    const request: RunRequest = { trigger: "fix", issues: [RUNTIME_ISSUE] };
    const { events, outcome } = await run({ llm, repo, project, request });

    expect(outcome.status).toBe("failed");
    const card = events.filter((e) => e.type === "message.created").at(-1);
    expect(card?.message).toMatchObject({ kind: "error", data: { type: "error", retryable: true, request } });
  });

  it("a fix on a project without a version fails without calling a model", async () => {
    const llm = scriptedLlm();
    const { events, outcome, repo } = await run({
      llm,
      request: { trigger: "fix", issues: [{ kind: "runtime", message: "boom" }] },
    });
    expect(outcome.status).toBe("failed");
    expect(llm.calls).toHaveLength(0);
    expect(events.at(-1)).toMatchObject({
      type: "run.failed",
      error: { code: "validation_error", message: NO_VERSION_TO_FIX_TEXT, retryable: false },
    });
    expect(repo.runs.get(RUN_ID)?.status).toBe("failed");
  });
});

describe("executeRun: self-check and repair", () => {
  it("[mock:syntax-error] is repaired exactly once and ends with a clean version", async () => {
    const llm = instantMock();
    const purposes: string[] = [];
    const spied: Llm = {
      generateObject: (call) => llm.generateObject(call),
      streamText: (call) => {
        purposes.push(call.purpose);
        return llm.streamText(call);
      },
    };
    const { repo, events, outcome } = await run({
      llm: spied,
      message: `做一个记账本 ${MOCK_KEYWORDS.syntaxError}`,
    });

    expect(purposes).toEqual(["write", "repair"]);
    expect(outcome.status).toBe("succeeded");
    const alex = completed(events, "alex");
    expect(stepsOf(alex)).toEqual([
      { kind: "write_file", status: "done" },
      { kind: "write_file", status: "done" },
      { kind: "write_file", status: "done" },
      { kind: "write_file", status: "done" },
      { kind: "check", status: "error" },
      { kind: "fix", status: "done" },
      { kind: "write_file", status: "done" },
      { kind: "check", status: "done" },
    ]);
    expect(alex?.steps?.[4].detail).toBe("发现 1 个问题");
    expect(alex?.data).toMatchObject({ issues: [] });

    const version = repo.versions.get(outcome.versionId ?? "");
    expect(version?.files).toEqual(MOCK_APP_FILES);
    expect(version?.version.issues).toBeNull();

    const appWrites = events.filter((e) => e.type === "file.completed" && e.path === "js/app.js");
    expect(appWrites).toHaveLength(2);
    expect(appWrites[1]).toMatchObject({ content: MOCK_APP_FILES["js/app.js"] });
    // Tokens of both rounds are counted.
    expect(alex?.meta?.tokensOut).toBeGreaterThan(completed(events, "mike")?.meta?.tokensOut ?? 0);
  });

  it("the repair gets only the failing file, the entry file and the issues", async () => {
    const llm = scriptedLlm({
      alex: [
        { text: alexReply({ "index.html": GOOD_INDEX, "js/app.js": BAD_APP, "notes.md": "# notes" }) },
        { text: alexReply({ "js/app.js": GOOD_APP }, { summary: "修好了。" }) },
      ],
    });
    const { outcome, repo } = await run({ llm });
    const repair = llm.calls[2];
    expect(repair.purpose).toBe("repair");
    expect(repair.prompt).toContain("## 需要修复的问题（自检发现）\n- js/app.js:1 语法错误");
    expect(repair.prompt).toContain('<file path="js/app.js">');
    expect(repair.prompt).toContain('<file path="index.html">');
    expect(repair.prompt).not.toContain('<file path="notes.md">');
    expect(repair.prompt).not.toContain("最近的对话");
    // The version keeps the first round's summary: it describes the app.
    expect(repo.versions.get(outcome.versionId ?? "")?.version.summary).toBe("写好了。");
  });

  it("still creates the version when the repair does not help, and records what is left", async () => {
    const llm = scriptedLlm({
      alex: [
        { text: alexReply({ "index.html": GOOD_INDEX, "js/app.js": BAD_APP }) },
        { text: alexReply({ "js/app.js": BAD_APP }) },
      ],
    });
    const { repo, events, outcome } = await run({ llm });
    expect(outcome.status).toBe("succeeded");
    expect(llm.calls).toHaveLength(3);

    const version = repo.versions.get(outcome.versionId ?? "");
    expect(version?.version.issues).toHaveLength(1);
    expect(version?.version.issues?.[0]).toMatchObject({ kind: "syntax", file: "js/app.js" });
    const alex = completed(events, "alex");
    expect(alex?.data).toMatchObject({ type: "code", issues: [{ kind: "syntax" }] });
    expect(alex?.steps?.at(-1)).toMatchObject({ kind: "check", status: "error", detail: "仍有 1 个问题" });
  });

  it("keeps the first round when the repair call itself fails", async () => {
    const llm = scriptedLlm({
      alex: [
        { text: alexReply({ "index.html": GOOD_INDEX, "js/app.js": BAD_APP }) },
        { text: "", fail: new LlmError("模型服务繁忙，请稍后再试。", { retryable: true }) },
      ],
    });
    const { repo, events, outcome } = await run({ llm });
    expect(outcome.status).toBe("succeeded");
    expect(repo.versions.get(outcome.versionId ?? "")?.version.issues).toHaveLength(1);
    expect(stepsOf(completed(events, "alex")).slice(-2)).toEqual([
      { kind: "check", status: "error" },
      { kind: "fix", status: "error" },
    ]);
  });

  it("keeps the first round when the timeout hits during the repair", async () => {
    const llm = scriptedLlm({
      alex: [
        { text: alexReply({ "index.html": GOOD_INDEX, "js/app.js": BAD_APP }) },
        { text: alexReply({ "js/app.js": GOOD_APP }) },
      ],
    });
    const { repo, outcome, events } = await run({
      llm,
      onEvent: (event, controller) => {
        if (event.type === "agent.step" && event.step.kind === "fix" && event.step.status === "running") {
          controller.abort(timeoutReason());
        }
      },
    });
    expect(outcome.status).toBe("succeeded");
    expect(repo.versions.get(outcome.versionId ?? "")?.files["js/app.js"]).toBe(BAD_APP);
    expect(repo.runs.get(RUN_ID)?.status).toBe("succeeded");
    expect(events.at(-1)?.type).toBe("run.completed");
  });

  it("skips the repair when too little time is left", async () => {
    const llm = scriptedLlm({ alex: [{ text: alexReply({ "index.html": GOOD_INDEX, "js/app.js": BAD_APP }) }] });
    const { outcome, events, repo } = await run({ llm, deadlineIn: 60_000 });
    expect(outcome.status).toBe("succeeded");
    expect(llm.calls).toHaveLength(2);
    expect(repo.versions.get(outcome.versionId ?? "")?.version.issues).toHaveLength(1);
    expect(completed(events, "alex")?.steps?.at(-1)?.detail).toContain("剩余时间不够修复");
  });

  it("a truncated index.html is caught although it has no JS to parse, and gets repaired", async () => {
    const llm = scriptedLlm({
      alex: [
        { text: '开始写。\n<file path="index.html">\n<!doctype html>\n<html><body><p>未完', finishReason: "length" },
        { text: alexReply({ "index.html": "<!doctype html>\n<html><body><p>完整</p></body></html>" }) },
      ],
    });
    const { repo, outcome, events } = await run({ llm });
    expect(llm.calls[2].prompt).toContain("- index.html index.html 没有写完（输出被截断）");
    expect(outcome.status).toBe("succeeded");
    const version = repo.versions.get(outcome.versionId ?? "");
    expect(version?.files["index.html"]).toContain("完整");
    expect(version?.version.issues).toBeNull();
    expect(stepsOf(completed(events, "alex"))[0]).toEqual({ kind: "write_file", status: "error" });
  });

  it("a reply cut off between files, without a summary, is treated as incomplete", async () => {
    const llm = scriptedLlm({
      alex: [
        { text: alexReply({ "index.html": "<!doctype html><p>ok</p>" }, { summary: null }), finishReason: "length" },
        { text: alexReply({ "styles.css": "p{}" }) },
      ],
    });
    await run({ llm });
    expect(llm.calls).toHaveLength(3);
    expect(llm.calls[2].prompt).toContain("输出达到长度上限");
  });

  it("drops a file with an invalid path, reports it, and lets the repair supply it", async () => {
    const llm = scriptedLlm({
      alex: [
        { text: alexReply({ "index.html": GOOD_INDEX, "../js/app.js": GOOD_APP }) },
        { text: alexReply({ "js/app.js": GOOD_APP }) },
      ],
    });
    const { repo, events, outcome } = await run({ llm });
    expect(llm.calls[2].prompt).toContain("文件路径不合法");
    expect(llm.calls[2].prompt).toContain("引用的文件不存在：js/app.js");
    // Nothing of the rejected file reaches the client.
    expect(events.some((e) => (e.type === "file.delta" || e.type === "file.completed") && e.path.includes(".."))).toBe(false);
    expect(repo.versions.get(outcome.versionId ?? "")?.files).toEqual(GOOD_FILES);
    expect(repo.versions.get(outcome.versionId ?? "")?.version.issues).toBeNull();
    expect(stepsOf(completed(events, "alex"))[1]).toEqual({ kind: "write_file", status: "error" });
  });

  it("applies deletes", async () => {
    const llm = scriptedLlm({
      alex: [
        {
          text:
            alexReply({ "index.html": "<!doctype html><p>x</p>", "old.js": "var a = 1;" }, { summary: null }) +
            '\n<delete path="old.js" />\n<summary>删掉了旧文件。</summary>',
        },
      ],
    });
    const { repo, events, outcome } = await run({ llm });
    expect(Object.keys(repo.versions.get(outcome.versionId ?? "")?.files ?? {})).toEqual(["index.html"]);
    expect(events).toContainEqual({ type: "file.deleted", path: "old.js" });
    expect(repo.projects.get("project-1")?.plan?.files.map((f) => f.path)).toEqual(["index.html"]);
  });
});

describe("executeRun: failures", () => {
  it("fails at once, without a repair, when Alex writes no file", async () => {
    const llm = scriptedLlm({ alex: [{ text: "我觉得这个需求还需要再讨论一下。" }] });
    const { repo, events, outcome } = await run({ llm });

    expect(llm.calls).toHaveLength(2);
    expect(outcome).toMatchObject({ status: "failed", error: { code: "llm_error", retryable: true } });
    expect(events.at(-1)).toMatchObject({ type: "run.failed", runId: RUN_ID });
    expect(repo.versions.size).toBe(0);
    expect(completed(events, "alex")).toBeUndefined();

    const stored = await repo.listMessages("project-1");
    expect(stored.map((m) => m.kind)).toEqual(["text", "plan", "error"]);
    expect(stored[2]).toMatchObject({
      role: "system",
      data: { type: "error", code: "llm_error", retryable: true, request: { trigger: "message", message: "做一个记账本" } },
    });
    expect(events.at(-2)).toEqual({ type: "message.created", message: stored[2] });
    expect(repo.runs.get(RUN_ID)).toMatchObject({ status: "failed", tokensIn: MIKE_USAGE.tokensIn + ALEX_USAGE.tokensIn });
  });

  it("fails when the result still breaks the file limits after the repair", async () => {
    const tooMany: Record<string, string> = { "index.html": "<!doctype html><p>x</p>" };
    for (let i = 0; i < MAX_FILES; i++) tooMany[`notes-${i}.md`] = "x";
    const llm = scriptedLlm({
      alex: [{ text: alexReply(tooMany) }, { text: alexReply({ "notes-0.md": "y" }) }],
    });
    const { repo, outcome } = await run({ llm });
    expect(outcome.status).toBe("failed");
    expect(outcome.error?.code).toBe("llm_error");
    expect(outcome.error?.message).toContain("超出了运行时限制");
    expect(outcome.error?.message).toContain(`超过上限 ${MAX_FILES} 个`);
    expect(repo.versions.size).toBe(0);
  });

  it("reports a model error in Alex's stream and keeps Mike's message", async () => {
    const llm = scriptedLlm({
      alex: [{ text: '<file path="index.html">\n<p>半截', fail: new LlmError("模型服务鉴权失败，请联系站点维护者。", { retryable: false, status: 401 }) }],
    });
    const { repo, events, outcome } = await run({ llm });
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "llm_error", message: "模型服务鉴权失败，请联系站点维护者。", retryable: false },
    });
    expect((await repo.listMessages("project-1")).map((m) => m.kind)).toEqual(["text", "plan", "error"]);
    expect(completed(events, "mike")).toBeDefined();
    expect(repo.runs.get(RUN_ID)?.error).toContain("llm_error");
    // Mike's tokens are counted even though the run failed, and Alex's call,
    // which broke off without reporting its usage, is estimated from its
    // prompt and the output it had produced.
    const alexCall = llm.calls.find((call) => call.agent === "alex");
    expect(repo.runs.get(RUN_ID)).toMatchObject({
      tokensIn: MIKE_USAGE.tokensIn + estimated((alexCall?.system ?? "") + (alexCall?.prompt ?? "")),
      tokensOut: MIKE_USAGE.tokensOut + estimated('<file path="index.html">\n<p>半截'),
    });
  });

  it("does not estimate a call that failed before any output", async () => {
    const llm = scriptedLlm({
      alex: [{ text: "", fail: new LlmError("模型服务鉴权失败，请联系站点维护者。", { retryable: false, status: 401 }) }],
    });
    const { repo, outcome } = await run({ llm });
    expect(outcome.status).toBe("failed");
    expect(repo.runs.get(RUN_ID)).toMatchObject({ tokensIn: MIKE_USAGE.tokensIn, tokensOut: MIKE_USAGE.tokensOut });
  });

  it("uses the reported usage, not the estimate, once a call finishes", async () => {
    const { repo, outcome } = await run({ llm: scriptedLlm({ alex: [{ text: alexReply(GOOD_FILES) }] }) });
    expect(outcome.status).toBe("succeeded");
    expect(repo.runs.get(RUN_ID)).toMatchObject({
      tokensIn: MIKE_USAGE.tokensIn + ALEX_USAGE.tokensIn,
      tokensOut: MIKE_USAGE.tokensOut + ALEX_USAGE.tokensOut,
    });
  });

  it("a failed first generation leaves the project without a plan", async () => {
    const llm = scriptedLlm({ alex: [{ text: "", fail: new LlmError("模型服务暂时不可用", { retryable: true }) }] });
    const { repo, outcome } = await run({ llm });
    expect(outcome.status).toBe("failed");
    const saved = repo.projects.get("project-1");
    expect(saved?.title).toBe("测试应用");
    expect(saved?.plan).toBeNull();
    expect(saved?.currentVersionId).toBeNull();
  });

  it("reports a model error from Mike", async () => {
    const llm = scriptedLlm({ mike: new LlmError("模型服务繁忙，请稍后再试。", { retryable: true, status: 429 }) });
    const { repo, events, outcome } = await run({ llm });
    expect(outcome.error).toEqual({ code: "llm_error", message: "模型服务繁忙，请稍后再试。", retryable: true });
    expect(types(events).slice(-2)).toEqual(["message.created", "run.failed"]);
    expect((await repo.listMessages("project-1")).map((m) => m.kind)).toEqual(["text", "error"]);
  });

  it("hides the details of an unexpected error", async () => {
    const repo = new FakeRepo();
    repo.failOn("updateProject", new Error("connect to postgres://user:secret@host/db failed"));
    const { outcome } = await run({ llm: instantMock(), repo });
    expect(outcome.error).toEqual({ code: "internal", message: "服务器出错了，请重试。", retryable: true });
  });

  it("times out as a failure that can be retried", async () => {
    const { repo, events, outcome } = await run({
      llm: instantMock(),
      onEvent: (event, controller) => {
        if (event.type === "file.delta") controller.abort(timeoutReason());
      },
    });
    expect(outcome).toMatchObject({ status: "failed", error: { code: "timeout", retryable: true } });
    expect(events.at(-1)).toMatchObject({ type: "run.failed", error: { code: "timeout" } });
    expect(repo.versions.size).toBe(0);
    expect(repo.runs.get(RUN_ID)?.status).toBe("failed");
  });

  it("still ends with a terminal event when the final status cannot be stored", async () => {
    const repo = new FakeRepo();
    repo.failOn("finishRun");
    const llm = scriptedLlm({ alex: [{ text: "没有文件" }] });
    const { events, outcome } = await run({ llm, repo });
    expect(outcome.status).toBe("failed");
    expect(events.at(-1)).toMatchObject({ type: "run.failed", error: { code: "llm_error" } });
  });
});

describe("executeRun: stopping", () => {
  async function expectStopped(harness: Harness, keptKinds: string[]) {
    const { repo, events, outcome } = harness;
    expect(outcome.status).toBe("cancelled");
    expect(repo.versions.size).toBe(0);
    expect(repo.projects.get("project-1")?.currentVersionId).toBeNull();
    expect(repo.runs.get(RUN_ID)).toMatchObject({ status: "cancelled", versionId: null });
    expect(types(events)).not.toContain("version.created");
    expect(types(events).slice(-2)).toEqual(["message.created", "run.cancelled"]);

    const stored = await repo.listMessages("project-1");
    expect(stored.map((m) => m.kind)).toEqual([...keptKinds, "text"]);
    expect(stored.at(-1)).toMatchObject({
      role: "system",
      content: STOPPED_TEXT,
      data: { type: "notice", notice: "cancelled" },
    });

    // The project is free again.
    const again = await repo.startRun({
      runId: "run-2",
      projectId: "project-1",
      ownerId: "owner-1",
      ipHash: "hash",
      quota: null,
      trigger: "message",
      userMessage: null,
      now: new Date(Date.parse("2026-06-01T08:01:00.000Z")),
    });
    expect(again.ok).toBe(true);
  }

  it("while Alex is writing: no version, Mike's message stays, Alex's is dropped", async () => {
    const harness = await run({
      llm: instantMock(),
      onEvent: (event, controller) => {
        if (event.type === "file.completed" && event.path === "styles.css") controller.abort();
      },
    });
    await expectStopped(harness, ["text", "plan"]);
    expect(completed(harness.events, "alex")).toBeUndefined();
    expect(completed(harness.events, "mike")).toBeDefined();
    // The name Mike gave is kept, but no plan: that only comes with a version.
    expect(harness.repo.projects.get("project-1")?.title).toBe("记账本");
    expect(harness.repo.projects.get("project-1")?.plan).toBeNull();
    expect(harness.repo.runs.get(RUN_ID)?.tokensIn).toBeGreaterThan(0);
  });

  it("while Mike is thinking: only the user's message stays", async () => {
    const harness = await run({
      llm: createMockLlm({ chunkDelayMs: null, planDelayMs: 60_000 }),
      onEvent: (event, controller) => {
        if (event.type === "agent.started" && event.agent === "mike") {
          setTimeout(() => controller.abort(), 0);
        }
      },
    });
    await expectStopped(harness, ["text"]);
    expect(completed(harness.events, "mike")).toBeUndefined();
  });

  it("between Mike and Alex: Alex never starts", async () => {
    const llm = scriptedLlm({ alex: [{ text: alexReply(GOOD_FILES) }] });
    const harness = await run({
      llm,
      onEvent: (event, controller) => {
        if (event.type === "agent.completed" && event.message.agent === "mike") controller.abort();
      },
    });
    await expectStopped(harness, ["text", "plan"]);
    expect(llm.calls).toHaveLength(1);
    expect(harness.events.some((e) => e.type === "agent.started" && e.agent === "alex")).toBe(false);
  });

  it("during the repair: nothing of the run is kept", async () => {
    const llm = scriptedLlm({
      alex: [
        { text: alexReply({ "index.html": GOOD_INDEX, "js/app.js": BAD_APP }) },
        { text: alexReply({ "js/app.js": GOOD_APP }) },
      ],
    });
    const harness = await run({
      llm,
      onEvent: (event, controller) => {
        if (event.type === "agent.step" && event.step.kind === "fix") controller.abort();
      },
    });
    await expectStopped(harness, ["text", "plan"]);
  });

  it("after the self-check, before saving: still stops", async () => {
    const harness = await run({
      llm: instantMock(),
      onEvent: (event, controller) => {
        if (event.type === "agent.step" && event.step.kind === "check" && event.step.status === "done") {
          controller.abort();
        }
      },
    });
    await expectStopped(harness, ["text", "plan"]);
    expect(harness.repo.calls).not.toContain("commitVersion");
  });

  it("once the version is being saved, a stop no longer undoes it", async () => {
    const controller = new AbortController();
    class StopDuringCommit extends FakeRepo {
      override async nextVersionNumber(projectId: string): Promise<number> {
        controller.abort();
        return super.nextVersionNumber(projectId);
      }
    }
    const repo = new StopDuringCommit();
    const { outcome, events } = await run({ llm: instantMock(), repo, controller });
    expect(outcome.status).toBe("succeeded");
    expect(repo.versions.size).toBe(1);
    expect(repo.runs.get(RUN_ID)?.status).toBe("succeeded");
    expect(events.at(-1)?.type).toBe("run.completed");
    expect((await repo.listMessages("project-1")).map((m) => m.kind)).toEqual(["text", "plan", "code", "version"]);
  });

  it("a signal that is already aborted stops before any model call", async () => {
    const controller = new AbortController();
    controller.abort();
    const llm = scriptedLlm();
    const harness = await run({ llm, controller });
    await expectStopped(harness, ["text"]);
    expect(llm.calls).toHaveLength(0);
  });
});

describe("executeRun: a stop frees the project at once", () => {
  const stopNotices = async (repo: FakeRepo) =>
    (await repo.listMessages("project-1")).filter((m) => m.data?.type === "notice");

  it("marks the run cancelled when the signal fires, before the model call has returned", async () => {
    const hold = gate();
    const llm = scriptedLlm({ alex: [{ text: alexReply(GOOD_FILES), hold: hold.promise }] });
    let finished = false;
    const { repo, events, controller, done } = await launch({ llm });
    void done.then(() => (finished = true));

    // Alex has started writing and his call is now stuck.
    await vi.waitFor(() => expect(filesBegun(events)).toBe(1));
    expect(repo.runs.get(RUN_ID)?.status).toBe("running");
    expect((await nextRun(repo, "run-early")).ok).toBe(false);

    controller.abort();
    await settleMicrotasks();

    // The model call has not noticed anything yet, and the run is not over...
    expect(finished).toBe(false);
    // ...but the project is already free: no 409 for the next message.
    expect(repo.runs.get(RUN_ID)).toMatchObject({ status: "cancelled", versionId: null });
    expect(await stopNotices(repo)).toHaveLength(1);
    expect((await nextRun(repo, "run-2")).ok).toBe(true);

    hold.open();
    const outcome = await done;
    expect(outcome.status).toBe("cancelled");
    expect(types(events).slice(-2)).toEqual(["message.created", "run.cancelled"]);
    // Winding down afterwards stores nothing a second time.
    expect(await stopNotices(repo)).toHaveLength(1);
    expect(repo.calls.filter((call) => call === "finishRun")).toHaveLength(1);
    expect(repo.versions.size).toBe(0);
    // The run that started in the meantime is untouched.
    expect(repo.runs.get("run-2")?.status).toBe("running");
  });

  it("does the same while Mike's call is stuck", async () => {
    const hold = gate();
    const llm = scriptedLlm({ mikeHold: hold.promise });
    const { repo, events, controller, done } = await launch({ llm });
    await vi.waitFor(() => expect(events.some((e) => e.type === "agent.step")).toBe(true));

    controller.abort();
    await settleMicrotasks();
    expect(repo.runs.get(RUN_ID)?.status).toBe("cancelled");
    expect((await nextRun(repo, "run-2")).ok).toBe(true);

    hold.open();
    expect((await done).status).toBe("cancelled");
    expect((await repo.listMessages("project-1")).map((m) => m.kind)).toEqual(["text", "text"]);
    expect(completed(events, "mike")).toBeUndefined();
  });

  it("stores the tokens of the model calls that had returned by then", async () => {
    const hold = gate();
    const llm = scriptedLlm({
      alex: [
        { text: alexReply({ "index.html": GOOD_INDEX, "js/app.js": BAD_APP }) },
        { text: alexReply({ "js/app.js": GOOD_APP }), hold: hold.promise },
      ],
    });
    const { repo, events, controller, done } = await launch({ llm });
    // Two files in the first round, and the repair has begun its one.
    await vi.waitFor(() => expect(filesBegun(events)).toBe(3));
    expect(events.some((e) => e.type === "agent.step" && e.step.kind === "fix")).toBe(true);

    controller.abort();
    await settleMicrotasks();
    // Mike's call and Alex's first round are known. The stuck repair has not
    // reported, so it is estimated: its prompt, and the one chunk it wrote.
    const repair = llm.calls.filter((call) => call.agent === "alex")[1];
    const firstChunk = alexReply({ "js/app.js": GOOD_APP }).slice(0, 24);
    expect(repo.runs.get(RUN_ID)).toMatchObject({
      status: "cancelled",
      tokensIn: MIKE_USAGE.tokensIn + ALEX_USAGE.tokensIn + estimated((repair?.system ?? "") + (repair?.prompt ?? "")),
      tokensOut: MIKE_USAGE.tokensOut + ALEX_USAGE.tokensOut + estimated(firstChunk),
    });
    hold.open();
    await done;
  });

  it("a stop after Mike has answered, but before that is stored as the outcome, still cancels", async () => {
    const repo = new FakeRepo();
    const seeded = repo.seedProject();
    repo.seedVersion(seeded.id, GOOD_FILES);
    const project = (await repo.getProjectForOwner(seeded.id, "owner-1")) as ProjectDTO;
    const llm = scriptedLlm({ mike: { intent: "question", reply: "存在本地。" } });

    const { outcome, events } = await run({
      llm,
      repo,
      project,
      message: "数据存在哪里？",
      onEvent: (event, controller) => {
        if (event.type === "agent.completed") controller.abort();
      },
    });
    expect(outcome.status).toBe("cancelled");
    expect(repo.runs.get(RUN_ID)?.status).toBe("cancelled");
    // The answer was complete, so it stays; the note comes after it.
    expect((await repo.listMessages(project.id)).map((m) => [m.role, m.content])).toEqual([
      ["user", "数据存在哪里？"],
      ["agent", "存在本地。"],
      ["system", STOPPED_TEXT],
    ]);
    expect(events.at(-1)?.type).toBe("run.cancelled");
  });

  it("a stop during the commit stores no stop notice and cancels nothing", async () => {
    const controller = new AbortController();
    class StopDuringCommit extends FakeRepo {
      override async commitVersion(input: Parameters<FakeRepo["commitVersion"]>[0]) {
        controller.abort();
        return super.commitVersion(input);
      }
    }
    const repo = new StopDuringCommit();
    const { outcome } = await run({ llm: instantMock(), repo, controller });
    expect(outcome.status).toBe("succeeded");
    expect(repo.runs.get(RUN_ID)?.status).toBe("succeeded");
    expect(await stopNotices(repo)).toHaveLength(0);
    expect(repo.calls).not.toContain("finishRun");
  });

  it("the soft timeout is not a stop: nothing is marked cancelled", async () => {
    const hold = gate();
    const llm = scriptedLlm({ alex: [{ text: alexReply(GOOD_FILES), hold: hold.promise }] });
    const { repo, events, controller, done } = await launch({ llm });
    await vi.waitFor(() => expect(filesBegun(events)).toBe(1));

    controller.abort(timeoutReason());
    await settleMicrotasks();
    expect(repo.runs.get(RUN_ID)?.status).toBe("running");

    hold.open();
    expect(await done).toMatchObject({ status: "failed", error: { code: "timeout" } });
    expect(repo.runs.get(RUN_ID)?.status).toBe("failed");
    expect(await stopNotices(repo)).toHaveLength(0);
  });

  it("still ends with run.cancelled when the cancelled status cannot be stored", async () => {
    const repo = new FakeRepo();
    repo.failOn("finishRun");
    const { outcome, events } = await run({
      llm: instantMock(),
      repo,
      onEvent: (event, controller) => {
        if (event.type === "file.delta") controller.abort();
      },
    });
    expect(outcome.status).toBe("cancelled");
    expect(events.at(-1)).toEqual({ type: "run.cancelled", runId: RUN_ID });
  });
});

describe("executeRun: context from earlier turns", () => {
  it("summarises finished turns for Mike and leaves the current message out of them", async () => {
    const repo = new FakeRepo();
    const project = repo.seedProject();
    await run({ llm: instantMock(), repo, project, message: "做一个记账本", runId: "run-a" });

    const current = (await repo.getProjectForOwner(project.id, "owner-1")) as ProjectDTO;
    const llm = scriptedLlm({ mike: { intent: "question", reply: "存在本地。" } });
    await run({ llm, repo, project: current, message: "数据存在哪里？", runId: "run-b" });

    const prompt = llm.calls[0].prompt;
    expect(prompt).toContain("## 最近的对话\n1. 用户：做一个记账本\n   结果：完成了记账本的第一个版本");
    expect(prompt.match(/数据存在哪里？/g)).toHaveLength(1);
    expect(prompt).toContain("当前是 v1");
    expect(prompt).toContain("- js/store.js（");
  });
});
