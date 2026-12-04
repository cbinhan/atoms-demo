import { beforeEach, describe, expect, it, vi } from "vitest";

import { STOPPED_TEXT } from "@/lib/agents/orchestrator";
import { createMockLlm } from "@/lib/llm/mock";
import { MOCK_APP_FILES, MOCK_APP_JS_RUNTIME_ERROR } from "@/lib/llm/mock-app";
import type { Llm } from "@/lib/llm/types";

import { FakeRepo } from "../../helpers/fake-repo";
import { alexReply, scriptedLlm } from "../../helpers/scripted-llm";

/**
 * The run route with its surroundings replaced: an in-memory repo, the mock
 * LLM, a fixed identity, and `after` recorded instead of executed.
 *
 * `after` is what keeps work alive on a platform that ends the function when
 * the client disconnects. These tests therefore wait for nothing but what the
 * route handed to `after`, and then look at what has been stored.
 */

const env = vi.hoisted(() => ({
  repo: null as unknown,
  llm: null as unknown,
  ownerId: "owner-1" as string | null,
  afterTasks: [] as unknown[],
}));

vi.mock("next/server", () => ({
  after: (task: unknown) => {
    env.afterTasks.push(task);
  },
}));
vi.mock("@/lib/db/repo", () => ({ getRepo: () => env.repo }));
vi.mock("@/lib/llm/provider", () => ({ getLlm: () => env.llm }));
vi.mock("@/lib/identity", () => ({
  getOwnerId: async () => env.ownerId,
  getIpHash: () => "ip-hash",
}));

const { POST } = await import("@/app/api/projects/[id]/runs/route");

const PROJECT_ID = "7b0f5a0e-58a5-4d4e-9d7c-2f6f3a1b9c10";

let repo: FakeRepo;

/** Alex pauses 5 ms between chunks: slow enough to interrupt, quick to finish. */
const slowMock = (): Llm => createMockLlm({ chunkDelayMs: [5, 5], planDelayMs: 0 });

beforeEach(() => {
  repo = new FakeRepo();
  repo.seedProject({ id: PROJECT_ID, ownerId: "owner-1" });
  env.repo = repo;
  env.llm = slowMock();
  env.ownerId = "owner-1";
  env.afterTasks = [];
});

function post(body: unknown, options: { signal?: AbortSignal; projectId?: string } = {}) {
  const projectId = options.projectId ?? PROJECT_ID;
  const request = new Request(`http://localhost/api/projects/${projectId}/runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: options.signal,
  });
  return POST(request, { params: Promise.resolve({ id: projectId }) });
}

const message = (text: string) => ({ trigger: "message", message: text });

/** Reads the stream until `text` has been seen, then leaves the rest unread. */
async function readUntil(response: Response, text: string): Promise<ReadableStreamDefaultReader<Uint8Array>> {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let seen = "";
  while (!seen.includes(text)) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`stream ended before "${text}"`);
    seen += decoder.decode(value, { stream: true });
  }
  return reader;
}

const onlyRun = () => {
  const runs = [...repo.runs.values()];
  expect(runs).toHaveLength(1);
  return runs[0];
};

describe("POST /api/projects/[id]/runs", () => {
  it("hands the run to after() as a promise, before the response is returned", async () => {
    const response = await post(message("做一个记账本"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/^text\/event-stream/);

    // A promise is registered with the platform at once. A callback would
    // only be run after the response has closed.
    expect(env.afterTasks).toHaveLength(1);
    expect(env.afterTasks[0]).toBeInstanceOf(Promise);
    expect(onlyRun().status).toBe("running");

    await response.body?.cancel();
    await env.afterTasks[0];
  });

  it("client disconnect: what was handed to after() stores the cancelled run and frees the project", async () => {
    const client = new AbortController();
    const response = await post(message("做一个记账本"), { signal: client.signal });
    await readUntil(response, "event: file.delta");

    // The client goes away. From here on, nothing of the response is read
    // and nothing is awaited except the task given to after().
    client.abort();
    await env.afterTasks[0];

    const run = onlyRun();
    expect(run).toMatchObject({ status: "cancelled", versionId: null });
    expect(run.finishedAt).not.toBeNull();
    expect(repo.versions.size).toBe(0);

    const stored = await repo.listMessages(PROJECT_ID);
    expect(stored.map((m) => [m.role, m.kind])).toEqual([
      ["user", "text"],
      ["agent", "plan"],
      ["system", "text"],
    ]);
    expect(stored.at(-1)).toMatchObject({ content: STOPPED_TEXT, data: { type: "notice", notice: "cancelled" } });

    // The next message is accepted: no 409.
    const next = await post(message("再来一次"));
    expect(next.status).toBe(200);
    await next.body?.cancel();
    await env.afterTasks[1];
  });

  it("the project is free the moment the abort arrives, while the model call is still stuck", async () => {
    // A model call that does not react to the abort until the test lets it.
    let release = () => {};
    const stuck = new Promise<void>((resolve) => {
      release = resolve;
    });
    const page = { "index.html": "<!doctype html><p>hi</p>" };
    env.llm = scriptedLlm({
      alex: [{ text: alexReply(page), hold: stuck }, { text: alexReply(page) }],
    });

    const client = new AbortController();
    const response = await post(message("做一个页面"), { signal: client.signal });
    await readUntil(response, '"kind":"write_file"');

    let firstRunOver = false;
    void (env.afterTasks[0] as Promise<unknown>).then(() => (firstRunOver = true));

    client.abort();
    // No timers, no waiting for after(): only promise callbacks already due.
    for (let i = 0; i < 20; i++) await Promise.resolve();

    expect(firstRunOver).toBe(false);
    expect(onlyRun().status).toBe("cancelled");

    // Sending again right away works, and this run completes.
    const next = await post(message("马上再发"));
    expect(next.status).toBe(200);
    await env.afterTasks[1];
    expect([...repo.runs.values()].map((run) => run.status)).toEqual(["cancelled", "succeeded"]);
    expect(repo.versions.size).toBe(1);

    // The first run winds down later and changes nothing any more.
    release();
    await env.afterTasks[0];
    expect([...repo.runs.values()].map((run) => run.status)).toEqual(["cancelled", "succeeded"]);
    expect((await repo.listMessages(PROJECT_ID)).filter((m) => m.content === STOPPED_TEXT)).toHaveLength(1);
    await next.body?.cancel();
  });

  it("notices the disconnect even after the request object has been garbage collected", async () => {
    const gc = (globalThis as { gc?: () => void }).gc;
    if (!gc) throw new Error("tests must run with --expose-gc (see vitest.config.mts)");

    const client = new AbortController();
    // post() builds the Request and lets go of it: from here on only the
    // route can keep it alive, as on a real server after the handler returns.
    const response = await post(message("做一个记账本"), { signal: client.signal });
    await readUntil(response, "event: file.delta");
    for (let i = 0; i < 5; i++) {
      gc();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    client.abort();
    await env.afterTasks[0];

    expect(onlyRun()).toMatchObject({ status: "cancelled", versionId: null });
    expect(repo.versions.size).toBe(0);
  });

  it("a cancelled response stream stops the run the same way", async () => {
    const response = await post(message("做一个记账本"));
    const reader = await readUntil(response, "event: file.delta");

    await reader.cancel();
    await env.afterTasks[0];

    expect(onlyRun().status).toBe("cancelled");
    expect((await repo.listMessages(PROJECT_ID)).at(-1)?.content).toBe(STOPPED_TEXT);
  });

  it("a run that is not interrupted is stored in full by the same task", async () => {
    env.llm = createMockLlm({ chunkDelayMs: null, planDelayMs: 0 });
    const response = await post(message("做一个记账本"));
    // Nobody reads the response; the task alone carries the run to its end.
    await env.afterTasks[0];

    expect(onlyRun()).toMatchObject({ status: "succeeded" });
    expect(repo.versions.size).toBe(1);
    expect((await repo.listMessages(PROJECT_ID)).map((m) => m.kind)).toEqual(["text", "plan", "code", "version"]);
    await response.body?.cancel();
  });

  it("a fix request is stored as a user message written from its issues and ends in a fix version", async () => {
    env.llm = createMockLlm({ chunkDelayMs: null, planDelayMs: 0 });
    repo.seedVersion(PROJECT_ID, { ...MOCK_APP_FILES, "js/app.js": MOCK_APP_JS_RUNTIME_ERROR });
    const issues = [{ kind: "runtime", message: "App.analytics is undefined", file: "js/app.js", line: 5 }];

    const response = await post({ trigger: "fix", issues });
    expect(response.status).toBe(200);
    await env.afterTasks[0];

    expect(onlyRun()).toMatchObject({ status: "succeeded", trigger: "fix" });
    const stored = await repo.listMessages(PROJECT_ID);
    expect(stored.map((m) => [m.role, m.kind])).toEqual([
      ["user", "text"],
      ["agent", "code"],
      ["system", "version"],
    ]);
    expect(stored[0].content).toBe("请修复以下 1 个问题：\n- js/app.js:5 App.analytics is undefined");
    const current = repo.projects.get(PROJECT_ID)?.currentVersionId ?? "";
    expect(repo.versions.get(current)?.version.source).toBe("fix");
    expect(repo.versions.get(current)?.files).toEqual(MOCK_APP_FILES);
    await response.body?.cancel();
  });

  it("refuses a fix request without issues", async () => {
    const response = await post({ trigger: "fix", issues: [] });
    expect(response.status).toBe(400);
    expect(repo.runs.size).toBe(0);
  });

  it("refuses a second run while one is running, with 409 busy, and stores nothing for it", async () => {
    const first = await post(message("第一个"));
    const second = await post(message("第二个"));

    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({
      error: { code: "busy", message: expect.stringContaining("还没有结束") },
    });
    expect(env.afterTasks).toHaveLength(1);
    expect((await repo.listMessages(PROJECT_ID)).filter((m) => m.role === "user")).toHaveLength(1);

    await first.body?.cancel();
    await env.afterTasks[0];
  });

  it("answers 404 for someone else's project and for a malformed id, without starting anything", async () => {
    env.ownerId = "someone-else";
    const foreign = await post(message("x"));
    expect(foreign.status).toBe(404);

    env.ownerId = "owner-1";
    const malformed = await post(message("x"), { projectId: "not-a-uuid" });
    expect(malformed.status).toBe(404);
    expect(await malformed.json()).toMatchObject({ error: { code: "not_found" } });

    expect(repo.runs.size).toBe(0);
    expect(env.afterTasks).toHaveLength(0);
  });

  it("answers 400 for an invalid body or a missing identity", async () => {
    expect((await post({ trigger: "message", message: "  " })).status).toBe(400);
    expect((await post({ trigger: "fix" })).status).toBe(400);
    expect((await post("not an object")).status).toBe(400);

    env.ownerId = null;
    const anonymous = await post(message("x"));
    expect(anonymous.status).toBe(400);
    expect(await anonymous.json()).toMatchObject({ error: { code: "validation_error" } });
    expect(repo.runs.size).toBe(0);
  });

  it("does not leave a run behind when preparing the run fails", async () => {
    // getLlm() throwing stands for a broken environment, e.g. a missing key.
    const provider = await import("@/lib/llm/provider");
    const getLlm = vi.spyOn(provider, "getLlm").mockImplementation(() => {
      throw new Error("Invalid environment variables: OPENROUTER_API_KEY");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await post(message("x"));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { code: "internal" } });
    // Nothing blocks the project afterwards.
    expect(repo.runs.size).toBe(0);
    expect(env.afterTasks).toHaveLength(0);
    expect(logged).toHaveBeenCalledOnce();

    getLlm.mockRestore();
    logged.mockRestore();
  });
});
