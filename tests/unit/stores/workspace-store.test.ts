import { describe, expect, it } from "vitest";

import { fixRequestText } from "@/lib/agents/fix-request";
import type {
  MessageDTO,
  ProjectDTO,
  RestoreResultDTO,
  RunEvent,
  VersionDTO,
  WorkspaceDTO,
} from "@/lib/sse/events";
import {
  applySnapshot,
  beginRun,
  exitViewing,
  fileContent,
  initialState,
  LOCAL_USER_MESSAGE_ID,
  progressText,
  publishChanged,
  reduceRunEvent,
  reduceRunEvents,
  requestFailed,
  setMobilePane,
  shownDraft,
  shownFiles,
  shownVersion,
  streamEnded,
  versionRestored,
  viewVersion,
  visiblePaths,
  type WorkspaceState,
} from "@/stores/workspace-store";

const at = "2026-06-01T08:00:00.000Z";
const now = new Date(at);

const project: ProjectDTO = {
  id: "p1",
  title: "临时标题",
  icon: null,
  plan: null,
  currentVersionId: null,
  slug: null,
  publishedVersionId: null,
  publishedAt: null,
  createdAt: at,
  updatedAt: at,
};

const version = (number: number): VersionDTO => ({
  id: `v${number}`,
  projectId: "p1",
  number,
  summary: "s",
  source: "generate",
  issues: null,
  createdAt: at,
});

const message = (overrides: Partial<MessageDTO>): MessageDTO => ({
  id: "m",
  projectId: "p1",
  runId: "r1",
  role: "agent",
  agent: "mike",
  kind: "text",
  content: "",
  data: null,
  steps: null,
  meta: null,
  createdAt: at,
  ...overrides,
});

const workspace = (overrides: Partial<WorkspaceDTO> = {}): WorkspaceDTO => ({
  project,
  messages: [],
  version: null,
  files: null,
  versions: [],
  activeRun: null,
  ...overrides,
});

const fresh = () => initialState(workspace());
const running = () => beginRun(fresh(), { trigger: "message", message: "做一个记账本" }, now);
const apply = (state: WorkspaceState, ...events: RunEvent[]) => reduceRunEvents(state, events);

describe("initialState", () => {
  it("starts idle without a version", () => {
    expect(fresh()).toMatchObject({ phase: "idle", version: null, files: {}, draft: null, selectedPath: null });
  });

  it("selects the entry file of an existing version", () => {
    const state = initialState(workspace({ version: version(1), files: { "js/app.js": "x", "index.html": "y" } }));
    expect(state.selectedPath).toBe("index.html");
  });

  it("waits when the server still has a run going", () => {
    expect(initialState(workspace({ activeRun: { id: "r", startedAt: at } })).phase).toBe("settling");
  });
});

describe("beginRun", () => {
  it("shows the user's message at once and enters the running phase", () => {
    const state = running();
    expect(state.phase).toBe("running");
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]).toMatchObject({ id: LOCAL_USER_MESSAGE_ID, role: "user", content: "做一个记账本" });
  });

  it("clears an old notice, an old local message and the follow override", () => {
    let state = requestFailed(running(), { code: "internal", message: "x", request: null });
    state = { ...state, followWriting: false };
    state = beginRun(state, { trigger: "message", message: "再来" }, now);
    expect(state.notice).toBeNull();
    expect(state.followWriting).toBe(true);
    expect(state.messages.map((m) => m.content)).toEqual(["再来"]);
  });
});

describe("reduceRunEvent: messages", () => {
  it("replaces the local user message with the stored one", () => {
    const stored = message({ id: "u1", role: "user", agent: null, content: "做一个记账本" });
    const state = apply(running(), { type: "run.started", runId: "r1" }, { type: "message.created", message: stored });
    expect(state.messages).toEqual([stored]);
  });

  it("appends other created messages once", () => {
    const card = message({ id: "c1", role: "system", agent: null, kind: "version", content: "v1" });
    const state = apply(running(), { type: "message.created", message: card }, { type: "message.created", message: card });
    expect(state.messages.map((m) => m.id)).toEqual([LOCAL_USER_MESSAGE_ID, "c1"]);
  });

  it("builds an agent message from started, delta, step and completed", () => {
    let state = apply(
      running(),
      { type: "agent.started", agent: "alex", messageId: "a1" },
      { type: "agent.delta", messageId: "a1", text: "我来写。" },
      { type: "agent.step", messageId: "a1", step: { id: "s1", kind: "write_file", label: "写入 index.html", status: "running" } },
      { type: "agent.delta", messageId: "a1", text: "\n\n写好了。" },
      { type: "agent.step", messageId: "a1", step: { id: "s1", kind: "write_file", label: "写入 index.html", status: "done" } },
      { type: "agent.step", messageId: "a1", step: { id: "s2", kind: "check", label: "自检", status: "running" } },
    );
    const draft = state.messages.at(-1);
    expect(draft).toMatchObject({ id: "a1", agent: "alex", kind: "code", streaming: true, content: "我来写。\n\n写好了。" });
    expect(draft?.steps).toEqual([
      { id: "s1", kind: "write_file", label: "写入 index.html", status: "done" },
      { id: "s2", kind: "check", label: "自检", status: "running" },
    ]);

    const final = message({ id: "a1", agent: "alex", kind: "code", content: "最终内容", steps: [] });
    state = apply(state, { type: "agent.completed", message: final });
    expect(state.messages.at(-1)).toEqual(final);
    expect(state.messages.at(-1)?.streaming).toBeUndefined();
  });

  it("ignores deltas for a message it does not know", () => {
    const before = running();
    const after = apply(before, { type: "agent.delta", messageId: "ghost", text: "x" });
    expect(after.messages).toEqual(before.messages);
  });

  it("merges project updates", () => {
    const state = apply(running(), { type: "project.updated", project: { title: "记账本", icon: "💰" } });
    expect(state.project).toMatchObject({ id: "p1", title: "记账本", icon: "💰" });
  });

  it("ignores an event type it does not know", () => {
    const before = running();
    expect(reduceRunEvent(before, { type: "run.paused" } as unknown as RunEvent)).toBe(before);
  });
});

describe("reduceRunEvent: files", () => {
  it("accumulates chunks, follows the file being written, and takes the completed content", () => {
    let state = apply(
      running(),
      { type: "file.delta", path: "index.html", chunk: "<p>" },
      { type: "file.delta", path: "index.html", chunk: "hi" },
    );
    expect(state.draft?.files["index.html"]).toBe("<p>hi");
    expect(state.draft?.writingPath).toBe("index.html");
    expect(state.selectedPath).toBe("index.html");

    state = apply(state, { type: "file.completed", path: "index.html", content: "<p>hi</p>" });
    expect(state.draft?.files["index.html"]).toBe("<p>hi</p>");
    expect(state.draft?.writingPath).toBeNull();

    state = apply(state, { type: "file.delta", path: "js/app.js", chunk: "var a;" });
    expect(state.selectedPath).toBe("js/app.js");
    expect(visiblePaths(state)).toEqual(["index.html", "js/app.js"]);
  });

  it("starts a file over when it is written a second time (repair)", () => {
    const state = apply(
      running(),
      { type: "file.delta", path: "js/app.js", chunk: "broken(" },
      { type: "file.completed", path: "js/app.js", content: "broken(" },
      { type: "file.delta", path: "js/app.js", chunk: "fixed" },
      { type: "file.delta", path: "js/app.js", chunk: "();" },
    );
    expect(state.draft?.files["js/app.js"]).toBe("fixed();");
    expect(state.draft?.complete["js/app.js"]).toBeUndefined();
  });

  it("does not move the selection once the user picked a file", () => {
    const state = apply(
      { ...running(), selectedPath: "index.html", followWriting: false },
      { type: "file.delta", path: "js/app.js", chunk: "x" },
    );
    expect(state.selectedPath).toBe("index.html");
  });

  it("hides a deleted file and shows it again if it is rewritten", () => {
    const withVersion = { ...running(), version: version(1), files: { "index.html": "a", "old.js": "b" } };
    let state = apply(withVersion, { type: "file.deleted", path: "old.js" });
    expect(visiblePaths(state)).toEqual(["index.html"]);
    state = apply(state, { type: "file.delta", path: "old.js", chunk: "new" });
    expect(visiblePaths(state)).toEqual(["index.html", "old.js"]);
    expect(fileContent(state, "old.js")).toBe("new");
    expect(fileContent(state, "index.html")).toBe("a");
  });

  it("version.created swaps version and files together and drops the draft", () => {
    const files = { "index.html": "<p>hi</p>", "js/app.js": "x" };
    const state = apply(
      running(),
      { type: "file.delta", path: "js/app.js", chunk: "x" },
      { type: "version.created", version: version(1), files },
    );
    expect(state.version?.id).toBe("v1");
    expect(state.files).toBe(files);
    expect(state.draft).toBeNull();
    expect(state.project.currentVersionId).toBe("v1");
    expect(state.selectedPath).toBe("js/app.js");
  });

  it("the draft never changes the files the preview uses", () => {
    const withVersion = { ...running(), version: version(1), files: { "index.html": "old" } };
    const state = apply(withVersion, { type: "file.completed", path: "index.html", content: "new" });
    expect(state.files).toBe(withVersion.files);
    expect(state.version).toBe(withVersion.version);
    expect(fileContent(state, "index.html")).toBe("new");
  });
});

describe("how a run ends", () => {
  const midRun = () =>
    apply(
      running(),
      { type: "message.created", message: message({ id: "u1", role: "user", agent: null, content: "x" }) },
      { type: "agent.started", agent: "mike", messageId: "k1" },
      { type: "agent.completed", message: message({ id: "k1", kind: "plan", content: "计划" }) },
      { type: "agent.started", agent: "alex", messageId: "a1" },
      { type: "file.delta", path: "index.html", chunk: "<p>" },
    );

  it.each([
    ["run.completed", { type: "run.completed", runId: "r1" }],
    ["run.failed", { type: "run.failed", runId: "r1", error: { code: "llm_error", message: "x", retryable: true } }],
    ["run.cancelled", { type: "run.cancelled", runId: "r1" }],
  ] as const)("%s returns to idle and drops unfinished work", (_name, event) => {
    const state = apply({ ...midRun(), stopping: true }, event);
    expect(state.phase).toBe("idle");
    expect(state.stopping).toBe(false);
    expect(state.draft).toBeNull();
    expect(state.messages.map((m) => m.id)).toEqual(["u1", "k1"]);
  });

  it("a stream that just ends leaves the running phase and waits for the server", () => {
    const state = streamEnded({ ...midRun(), stopping: true });
    expect(state.phase).toBe("settling");
    expect(state.stopping).toBe(true);
    expect(state.draft).toBeNull();
    expect(state.messages.map((m) => m.id)).toEqual(["u1", "k1"]);
  });

  it("a refused request shows a notice and goes back to idle", () => {
    const notice = { code: "internal" as const, message: "服务器出错了", request: null };
    const state = requestFailed(running(), notice);
    expect(state).toMatchObject({ phase: "idle", notice });
    // The user's words stay visible above the error.
    expect(state.messages[0].id).toBe(LOCAL_USER_MESSAGE_ID);
  });

  it("a busy project waits instead", () => {
    expect(requestFailed(running(), { code: "busy", message: "忙", request: null }).phase).toBe("settling");
  });
});

describe("applySnapshot", () => {
  const stored = [
    message({ id: "u1", role: "user", agent: null, content: "x" }),
    message({ id: "n1", role: "system", agent: null, content: "已停止" }),
  ];

  it("takes the server's messages and version and returns to idle", () => {
    const settling = streamEnded({ ...running(), stopping: true });
    const state = applySnapshot(
      settling,
      workspace({ messages: stored, version: version(2), files: { "index.html": "x" } }),
    );
    expect(state).toMatchObject({ phase: "idle", stopping: false, messages: stored });
    expect(state.version?.number).toBe(2);
    expect(state.selectedPath).toBe("index.html");
  });

  it("keeps waiting while the server still reports a run", () => {
    const settling = streamEnded({ ...running(), stopping: true });
    const state = applySnapshot(settling, workspace({ messages: stored, activeRun: { id: "r", startedAt: at } }));
    expect(state).toMatchObject({ phase: "settling", stopping: true });
  });

  it("keeps the tab, a still valid selection and a local notice", () => {
    const notice = { code: "internal" as const, message: "连接中断", request: null };
    const before: WorkspaceState = {
      ...fresh(),
      tab: "code",
      selectedPath: "js/app.js",
      notice,
      files: { "index.html": "a", "js/app.js": "b" },
    };
    const state = applySnapshot(before, workspace({ version: version(1), files: { "index.html": "a", "js/app.js": "b" } }));
    expect(state).toMatchObject({ tab: "code", selectedPath: "js/app.js", notice });
  });
});

describe("progressText", () => {
  it("is null when nothing is going on", () => {
    expect(progressText(fresh())).toBeNull();
  });

  it("names the agent and its running step", () => {
    let state = running();
    expect(progressText(state)).toBe("正在准备…");
    state = apply(state, { type: "agent.started", agent: "mike", messageId: "k1" });
    expect(progressText(state)).toBe("Mike 正在工作…");
    state = apply(
      state,
      { type: "agent.completed", message: message({ id: "k1" }) },
      { type: "agent.started", agent: "alex", messageId: "a1" },
      { type: "agent.step", messageId: "a1", step: { id: "s1", kind: "write_file", label: "写入 js/app.js", status: "running" } },
    );
    expect(progressText(state)).toBe("Alex 正在写入 js/app.js…");
  });

  it("says so while stopping or waiting", () => {
    expect(progressText({ ...running(), stopping: true })).toBe("正在停止…");
    expect(progressText(streamEnded(running()))).toBe("正在等待上一次生成结束…");
  });
});

describe("fix requests", () => {
  it("show the request written from the issues at once", () => {
    const issues = [{ kind: "runtime" as const, message: "boom", file: "js/app.js", line: 3 }];
    const state = beginRun(fresh(), { trigger: "fix", issues }, now);
    expect(state.phase).toBe("running");
    expect(state.messages.at(-1)).toMatchObject({
      id: LOCAL_USER_MESSAGE_ID,
      role: "user",
      content: fixRequestText(issues),
    });
  });
});

describe("versions", () => {
  const V1_FILES = { "index.html": "<p>1</p>", "js/old.js": "1;" };
  const V2_FILES = { "index.html": "<p>2</p>", "js/app.js": "2;" };

  /** A project at v2 with v1 before it. */
  const atV2 = () =>
    initialState(
      workspace({
        project: { ...project, currentVersionId: "v2" },
        version: version(2),
        files: V2_FILES,
        versions: [version(2), version(1)],
      }),
    );

  it("starts with the server's list", () => {
    expect(atV2().versions.map((v) => v.number)).toEqual([2, 1]);
    expect(atV2().viewing).toBeNull();
  });

  it("a new version goes to the top of the list, once", () => {
    const created: RunEvent = { type: "version.created", version: version(3), files: V2_FILES };
    const state = apply(atV2(), created, created);
    expect(state.versions.map((v) => v.number)).toEqual([3, 2, 1]);
  });

  it("viewing an older version shows its files without touching the current ones", () => {
    const before = { ...atV2(), tab: "versions" as const, selectedPath: "js/app.js" };
    const state = viewVersion(before, { version: version(1), files: V1_FILES, plan: null });

    expect(shownVersion(state)?.number).toBe(1);
    expect(shownFiles(state)).toBe(V1_FILES);
    expect(state.version?.number).toBe(2);
    expect(state.files).toBe(V2_FILES);
    // From the versions tab straight to what it looks like.
    expect(state.tab).toBe("preview");
    // The selected file does not exist in v1.
    expect(state.selectedPath).toBe("index.html");
    expect(visiblePaths({ files: shownFiles(state), draft: shownDraft(state) })).toEqual(["index.html", "js/old.js"]);
  });

  it("a run's draft is not shown over a viewed version", () => {
    const viewing = viewVersion(atV2(), { version: version(1), files: V1_FILES, plan: null });
    const withDraft: WorkspaceState = {
      ...viewing,
      draft: { files: { "js/new.js": "x" }, complete: {}, deleted: [], writingPath: "js/new.js" },
    };
    expect(shownDraft(withDraft)).toBeNull();
  });

  it("viewing the current version, or going back, shows the current one", () => {
    const viewing = viewVersion(atV2(), { version: version(1), files: V1_FILES, plan: null });
    expect(exitViewing(viewing).viewing).toBeNull();
    expect(viewVersion(viewing, { version: version(2), files: V2_FILES, plan: null }).viewing).toBeNull();
    expect(shownFiles(exitViewing(viewing))).toBe(V2_FILES);
  });

  it("sending a message or a fix ends the view", () => {
    const viewing = viewVersion(atV2(), { version: version(1), files: V1_FILES, plan: null });
    expect(beginRun(viewing, { trigger: "message", message: "改一下" }, now).viewing).toBeNull();
  });

  it("a restore makes the copy current, lists it and shows its card", () => {
    const viewing = { ...viewVersion(atV2(), { version: version(1), files: V1_FILES, plan: null }), restoringId: "v1" };
    const restored: VersionDTO = { ...version(3), source: "restore", summary: "恢复自 v1" };
    const card = message({
      id: "card-3",
      role: "system",
      agent: null,
      runId: null,
      kind: "version",
      content: "恢复自 v1",
      data: { type: "version", versionId: "v3", number: 3, source: "restore" },
    });
    const result: RestoreResultDTO = {
      version: restored,
      files: V1_FILES,
      plan: null,
      project: { ...project, currentVersionId: "v3" },
      message: card,
    };

    const state = versionRestored(viewing, result);
    expect(state).toMatchObject({ viewing: null, restoringId: null });
    expect(state.version).toEqual(restored);
    expect(state.files).toBe(V1_FILES);
    expect(state.project.currentVersionId).toBe("v3");
    expect(state.versions.map((v) => v.number)).toEqual([3, 2, 1]);
    expect(state.messages.at(-1)).toEqual(card);
    // Applying it twice changes nothing more.
    expect(versionRestored(state, result).messages.filter((m) => m.id === "card-3")).toHaveLength(1);
  });

  it("a snapshot keeps a view of a version that is still older, and ends one that became current", () => {
    const viewing = viewVersion(atV2(), { version: version(1), files: V1_FILES, plan: null });
    const same = workspace({ version: version(2), files: V2_FILES, versions: [version(2), version(1)] });
    expect(applySnapshot(viewing, same).viewing?.version.number).toBe(1);

    const viewingV2 = { ...atV2(), viewing: { version: version(2), files: V2_FILES, plan: null } };
    const nowCurrent = workspace({ version: version(2), files: V2_FILES, versions: [version(2), version(1)] });
    expect(applySnapshot(viewingV2, nowCurrent).viewing).toBeNull();

    const later = workspace({ version: version(3), files: V2_FILES, versions: [version(3), version(2), version(1)] });
    const state = applySnapshot(viewing, later);
    expect(state.versions.map((v) => v.number)).toEqual([3, 2, 1]);
    expect(state.viewing?.version.number).toBe(1);
  });
});

describe("publishChanged", () => {
  it("takes the publish fields and nothing else", () => {
    const state = apply(
      running(),
      { type: "version.created", version: version(2), files: { "index.html": "v2" } },
    );
    // The server answered while a run was committing v2: its project still
    // has v1 as the current version, and an older title.
    const answer: ProjectDTO = {
      ...project,
      title: "旧标题",
      currentVersionId: "v1",
      slug: "app-abc123",
      publishedVersionId: "v1",
      publishedAt: at,
    };
    const next = publishChanged(state, answer);
    expect(next.project).toMatchObject({
      title: "临时标题",
      currentVersionId: "v2",
      slug: "app-abc123",
      publishedVersionId: "v1",
      publishedAt: at,
    });
    expect(next.version).toBe(state.version);
    expect(next.phase).toBe("running");
  });

  it("taking it offline clears the published version and keeps the slug", () => {
    const published = publishChanged(fresh(), { slug: "app-abc123", publishedVersionId: "v1", publishedAt: at });
    const offline = publishChanged(published, { slug: "app-abc123", publishedVersionId: null, publishedAt: null });
    expect(offline.project).toMatchObject({ slug: "app-abc123", publishedVersionId: null, publishedAt: null });
  });
});

describe("narrow screens: one pane at a time (SPEC §1.2)", () => {
  const created = (state: WorkspaceState) =>
    apply(state, { type: "version.created", version: version(1), files: { "index.html": "x" } });

  it("starts on the chat", () => {
    expect(fresh()).toMatchObject({ mobilePane: "chat", previewUnseen: false });
  });

  it("a run brings the chat up, where its progress shows", () => {
    const onPreview = setMobilePane(fresh(), "preview");
    expect(beginRun(onPreview, { trigger: "message", message: "改一下" }, now).mobilePane).toBe("chat");
  });

  it("marks the preview when a version arrives while the chat is shown, until it is opened", () => {
    const state = created(running());
    expect(state.previewUnseen).toBe(true);
    const opened = setMobilePane(state, "preview");
    expect(opened).toMatchObject({ mobilePane: "preview", previewUnseen: false });
    // Going back to the chat does not bring the mark back.
    expect(setMobilePane(opened, "chat").previewUnseen).toBe(false);
  });

  it("does not mark a version that arrives while the preview is shown", () => {
    const state = setMobilePane(running(), "preview");
    expect(created(state).previewUnseen).toBe(false);
  });

  it("a restore marks the preview too", () => {
    const state = versionRestored(fresh(), {
      version: version(2),
      files: { "index.html": "y" },
      plan: null,
      project,
      message: message({ id: "card", role: "system", kind: "version" }),
    });
    expect(state.previewUnseen).toBe(true);
  });
});
