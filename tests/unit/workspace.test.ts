import { describe, expect, it } from "vitest";

import { isUuid, readJson } from "@/lib/api-server";
import { loadWorkspace, provisionalTitle } from "@/lib/workspace";

import { ZOMBIE_RUN_TEXT } from "@/lib/db/repo";

import { FakeRepo } from "../helpers/fake-repo";

const P1 = "0b6f9f2e-3c1d-4f6a-8e2b-1a2b3c4d5e6f";
const MISSING = "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a";

describe("provisionalTitle", () => {
  it("uses the start of the prompt on one line", () => {
    expect(provisionalTitle("  做一个\n番茄钟  ")).toBe("做一个 番茄钟");
    expect(provisionalTitle("做一个番茄钟，可以设置专注时长，并统计今天完成的番茄数")).toBe(
      "做一个番茄钟，可以设置专注时长，并统计今…",
    );
    expect(Array.from(provisionalTitle("字".repeat(50)))).toHaveLength(21);
  });
});

describe("loadWorkspace", () => {
  const now = new Date("2026-06-01T08:00:00.000Z");

  it("returns null for a missing project and for someone else's, alike", async () => {
    const repo = new FakeRepo();
    repo.seedProject({ id: P1, ownerId: "alice" });
    expect(await loadWorkspace(repo, P1, "bob", now)).toBeNull();
    expect(await loadWorkspace(repo, MISSING, "alice", now)).toBeNull();
    // Nothing else is read for a stranger.
    expect(repo.calls).toEqual(["getProjectForOwner", "getProjectForOwner"]);
  });

  it("a new project has no version, no files and no active run", async () => {
    const repo = new FakeRepo();
    repo.seedProject({ id: P1, ownerId: "alice" });
    expect(await loadWorkspace(repo, P1, "alice", now)).toMatchObject({
      project: { id: P1 },
      messages: [],
      version: null,
      files: null,
      versions: [],
      activeRun: null,
    });
  });

  it("includes the current version's files and a running run", async () => {
    const repo = new FakeRepo();
    repo.seedProject({ id: P1, ownerId: "alice" });
    repo.seedVersion(P1, { "index.html": "<p>old</p>" }, 2);
    repo.seedVersion(P1, { "index.html": "<p>x</p>" }, 3);
    await repo.startRun({
      runId: "r1",
      projectId: P1,
      ownerId: "alice",
      ipHash: "h",
      quota: null,
      trigger: "message",
      userMessage: null,
      now,
    });

    const workspace = await loadWorkspace(repo, P1, "alice", now);
    expect(workspace?.version?.number).toBe(3);
    expect(workspace?.files).toEqual({ "index.html": "<p>x</p>" });
    // The list for the versions tab: newest first, without files.
    expect(workspace?.versions.map((version) => version.number)).toEqual([3, 2]);
    expect(JSON.stringify(workspace?.versions)).not.toContain("<p>");
    expect(workspace?.activeRun).toEqual({ id: "r1", startedAt: now.toISOString() });
    expect(JSON.stringify(workspace)).not.toContain("alice");
  });

  it("does not report a run that has been running for more than six minutes", async () => {
    const repo = new FakeRepo();
    repo.seedProject({ id: P1, ownerId: "alice" });
    await repo.startRun({
      runId: "r1",
      projectId: P1,
      ownerId: "alice",
      ipHash: "h",
      quota: null,
      trigger: "message",
      userMessage: null,
      now,
    });
    const later = new Date(now.getTime() + 6 * 60 * 1000 + 1);
    expect((await loadWorkspace(repo, P1, "alice", later))?.activeRun).toBeNull();
  });

  it("refuses a missing identity or a malformed id without reading anything", async () => {
    const repo = new FakeRepo();
    repo.seedProject({ id: P1, ownerId: "alice" });
    expect(await loadWorkspace(repo, P1, null, now)).toBeNull();
    expect(await loadWorkspace(repo, "p1", "alice", now)).toBeNull();
    expect(repo.calls).toEqual([]);
  });
});

describe("loadWorkspace: a run that died (SPEC §3)", () => {
  const now = new Date("2026-06-01T08:00:00.000Z");
  const later = new Date(now.getTime() + 6 * 60 * 1000 + 1);

  async function withDeadRun(trigger: "message" | "fix") {
    const repo = new FakeRepo();
    repo.seedProject({ id: P1, ownerId: "alice" });
    await repo.startRun({
      runId: "r1",
      projectId: P1,
      ownerId: "alice",
      ipHash: "h",
      quota: null,
      trigger,
      userMessage: {
        id: "u1",
        projectId: P1,
        runId: "r1",
        role: "user",
        agent: null,
        kind: "text",
        content: "做一个番茄钟",
        data: null,
        steps: null,
        meta: null,
        createdAt: now,
      },
      now,
    });
    return repo;
  }

  it("is failed on the next load and leaves an error card that retries the original message", async () => {
    const repo = await withDeadRun("message");
    const workspace = await loadWorkspace(repo, P1, "alice", later);
    expect(repo.runs.get("r1")?.status).toBe("failed");
    expect(workspace?.activeRun).toBeNull();
    expect(workspace?.messages.at(-1)).toMatchObject({
      role: "system",
      kind: "error",
      content: ZOMBIE_RUN_TEXT,
      data: { type: "error", retryable: true, request: { trigger: "message", message: "做一个番茄钟" } },
    });
  });

  it("leaves one card, however often the workspace is loaded", async () => {
    const repo = await withDeadRun("message");
    await loadWorkspace(repo, P1, "alice", later);
    const workspace = await loadWorkspace(repo, P1, "alice", new Date(later.getTime() + 1000));
    expect(workspace?.messages.filter((m) => m.kind === "error")).toHaveLength(1);
  });

  it("a dead fix run gets a card without retry: its issues are not stored", async () => {
    const repo = await withDeadRun("fix");
    const workspace = await loadWorkspace(repo, P1, "alice", later);
    expect(workspace?.messages.at(-1)?.data).toMatchObject({ type: "error", retryable: false, request: null });
  });

  it("a run that is still within six minutes is left alone", async () => {
    const repo = await withDeadRun("message");
    const workspace = await loadWorkspace(repo, P1, "alice", new Date(now.getTime() + 60_000));
    expect(workspace?.activeRun).toEqual({ id: "r1", startedAt: now.toISOString() });
    expect(workspace?.messages.map((m) => m.kind)).toEqual(["text"]);
  });
});

describe("request helpers", () => {
  it("isUuid accepts generated ids only", () => {
    expect(isUuid(crypto.randomUUID())).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("")).toBe(false);
    expect(isUuid("../../etc/passwd")).toBe(false);
  });

  it("readJson gives undefined for a missing or broken body", async () => {
    const make = (body?: string) => new Request("http://localhost/x", { method: "POST", body });
    expect(await readJson(make('{"a":1}'))).toEqual({ a: 1 });
    expect(await readJson(make("{nope"))).toBeUndefined();
    expect(await readJson(make())).toBeUndefined();
  });
});
