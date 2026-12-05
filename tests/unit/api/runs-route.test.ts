import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { STOPPED_TEXT } from "@/lib/agents/orchestrator";
import { createMockLlm } from "@/lib/llm/mock";
import { MOCK_APP_FILES, MOCK_APP_JS_RUNTIME_ERROR } from "@/lib/llm/mock-app";
import type { Llm } from "@/lib/llm/types";
import { BUDGET_EXCEEDED_TEXT, IN_FLIGHT_TOKEN_RESERVE, RATE_LIMITED_TEXT, utcDayStart } from "@/lib/ratelimit";

import { FakeRepo, type FakeRun } from "../../helpers/fake-repo";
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
  limits: { RATE_LIMIT_RUNS_PER_DAY: 30, RATE_LIMIT_RUNS_PER_IP_PER_DAY: 60, GLOBAL_DAILY_TOKEN_BUDGET: 3_000_000 },
}));

vi.mock("next/server", () => ({
  after: (task: unknown) => {
    env.afterTasks.push(task);
  },
}));
// The real module's constants (the zombie card's text), with the fake repo.
vi.mock("@/lib/db/repo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/repo")>()),
  getRepo: () => env.repo,
}));
vi.mock("@/lib/llm/provider", () => ({ getLlm: () => env.llm }));
vi.mock("@/lib/env", () => ({ getEnv: () => env.limits }));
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
  env.limits = { RATE_LIMIT_RUNS_PER_DAY: 30, RATE_LIMIT_RUNS_PER_IP_PER_DAY: 60, GLOBAL_DAILY_TOKEN_BUDGET: 3_000_000 };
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

describe("POST /api/projects/[id]/runs: daily quota (SPEC §10)", () => {
  /** Earlier runs of today, in another project so that none blocks this one. */
  type SeedFields = Partial<Pick<FakeRun, "ownerId" | "ipHash" | "tokensOut" | "status" | "versionId">>;
  const seedToday = (count: number, fields: SeedFields = {}) => {
    for (let i = 0; i < count; i++) {
      repo.seedRun({
        id: `earlier-${repo.runs.size}`,
        projectId: "other-project",
        // A moment ago: still today unless the test runs across midnight UTC.
        startedAt: new Date(Date.now() - 1000 - i),
        ownerId: "owner-1",
        ipHash: "ip-hash",
        tokensOut: 0,
        ...fields,
      });
    }
  };

  async function expectAccepted() {
    const response = await post(message("再做一个"));
    expect(response.status).toBe(200);
    await response.body?.cancel();
    await env.afterTasks[0];
  }

  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => logged.mockRestore());

  async function expectRefused(code: "rate_limited" | "budget_exceeded", message: string) {
    const before = repo.runs.size;
    const response = await post({ trigger: "message", message: "再做一个" });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: { code, message } });
    const retryAfter = Number(response.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(24 * 60 * 60);
    // Nothing was started or stored.
    expect(repo.runs.size).toBe(before);
    expect(await repo.listMessages(PROJECT_ID)).toEqual([]);
    expect(env.afterTasks).toHaveLength(0);
    // One log line with the reason, and nothing that identifies the caller.
    const line = logged.mock.calls.map((call: unknown[]) => String(call[0])).find((text: string) => text.includes('"quota"'));
    expect(JSON.parse(line ?? "{}")).toEqual({ event: "quota", code, route: "runs" });
    expect(line).not.toContain("ip-hash");
    expect(line).not.toContain("owner-1");
  }

  it("refuses the run after this browser's daily runs, with 429 and the reset time", async () => {
    env.limits.RATE_LIMIT_RUNS_PER_DAY = 2;
    seedToday(2);
    await expectRefused("rate_limited", RATE_LIMITED_TEXT);
  });

  it("refuses the run after the IP's daily runs, whichever browser it is", async () => {
    env.limits.RATE_LIMIT_RUNS_PER_IP_PER_DAY = 3;
    seedToday(3, { ownerId: "someone-else" });
    await expectRefused("rate_limited", RATE_LIMITED_TEXT);
  });

  it("refuses the run once the site's tokens for the day are used up", async () => {
    env.limits.GLOBAL_DAILY_TOKEN_BUDGET = 10_000;
    seedToday(1, { ownerId: "someone-else", ipHash: "elsewhere", tokensOut: 10_000 });
    await expectRefused("budget_exceeded", BUDGET_EXCEEDED_TEXT);
  });

  it("counts runs still going on against the budget before their tokens are known", async () => {
    env.limits.GLOBAL_DAILY_TOKEN_BUDGET = IN_FLIGHT_TOKEN_RESERVE + 5_000;
    repo.seedRun({ id: "busy-elsewhere", projectId: "other-project", startedAt: new Date(), status: "running", ownerId: "x", ipHash: "y" });
    seedToday(1, { ownerId: "x", ipHash: "y", tokensOut: 5_000 });
    await expectRefused("budget_exceeded", BUDGET_EXCEEDED_TEXT);
  });

  it("starts a new count every UTC day", async () => {
    env.limits.RATE_LIMIT_RUNS_PER_DAY = 2;
    for (let i = 0; i < 5; i++) {
      repo.seedRun({ id: `yesterday-${i}`, projectId: "other-project", startedAt: new Date(utcDayStart(new Date()).getTime() - 1 - i) });
    }
    const response = await post(message("今天第一次"));
    expect(response.status).toBe(200);
    await response.body?.cancel();
    await env.afterTasks[0];
  });

  it("the last run of the day goes to one of two requests sent together", async () => {
    // Both pass the first check; the database's check at the insert, made
    // under a lock, lets only one through.
    env.limits.RATE_LIMIT_RUNS_PER_DAY = 1;
    const quiet = vi.spyOn(repo, "getQuotaUsage").mockResolvedValueOnce({
      ownerRuns: 0,
      ipRuns: 0,
      tokens: 0,
      inFlightRuns: 0,
    });
    seedToday(1);
    await expectRefused("rate_limited", RATE_LIMITED_TEXT);
    // The refusal counted again to name the limit.
    expect(quiet).toHaveBeenCalledTimes(2);
  });

  describe("runs given back (failed without a version)", () => {
    it("does not count a failed run that produced no version", async () => {
      env.limits.RATE_LIMIT_RUNS_PER_DAY = 2;
      seedToday(1);
      seedToday(1, { status: "failed", tokensOut: 4_000 });
      await expectAccepted();
    });

    it("counts a run the user stopped", async () => {
      env.limits.RATE_LIMIT_RUNS_PER_DAY = 2;
      seedToday(1);
      seedToday(1, { status: "cancelled" });
      await expectRefused("rate_limited", RATE_LIMITED_TEXT);
    });

    it("gives back at most 3 a day", async () => {
      env.limits.RATE_LIMIT_RUNS_PER_DAY = 2;
      seedToday(5, { status: "failed" });
      await expectRefused("rate_limited", RATE_LIMITED_TEXT);
    });

    it("gives runs back to the IP too, with the same cap", async () => {
      env.limits.RATE_LIMIT_RUNS_PER_IP_PER_DAY = 3;
      seedToday(2, { ownerId: "someone-else" });
      seedToday(3, { ownerId: "someone-else", status: "failed" });
      await expectAccepted();
    });

    it("gives back a crashed run before any sweep has failed it", async () => {
      env.limits.RATE_LIMIT_RUNS_PER_DAY = 1;
      // Still marked running, past the zombie window: the first check already
      // gives it back, and the sweep in startRun fails it before the insert.
      repo.seedRun({
        id: "crashed",
        projectId: "other-project",
        startedAt: new Date(Date.now() - 7 * 60 * 1000),
        status: "running",
        ownerId: "owner-1",
        ipHash: "ip-hash",
      });
      await expectAccepted();
      expect(repo.runs.get("crashed")?.status).toBe("failed");
    });

    it("still counts the tokens of a run given back against the site's budget", async () => {
      env.limits.GLOBAL_DAILY_TOKEN_BUDGET = 10_000;
      seedToday(1, { status: "failed", tokensOut: 10_000 });
      await expectRefused("budget_exceeded", BUDGET_EXCEEDED_TEXT);
    });
  });

  it("checks the owner before the quota: a stranger gets 404, not 429", async () => {
    env.limits.RATE_LIMIT_RUNS_PER_DAY = 1;
    seedToday(1, { ownerId: "owner-2" });
    env.ownerId = "owner-2";
    const response = await post(message("x"));
    expect(response.status).toBe(404);
  });
});
