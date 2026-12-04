import { describe, expect, it } from "vitest";

import { jsonError, readApiError } from "@/lib/api-error";
import { isUuid, readJson } from "@/lib/api-server";
import { loadWorkspace, provisionalTitle } from "@/lib/workspace";

import { FakeRepo } from "../helpers/fake-repo";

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
    repo.seedProject({ id: "p1", ownerId: "alice" });
    expect(await loadWorkspace(repo, "p1", "bob", now)).toBeNull();
    expect(await loadWorkspace(repo, "nope", "alice", now)).toBeNull();
    // Nothing else is read for a stranger.
    expect(repo.calls).toEqual(["getProjectForOwner", "getProjectForOwner"]);
  });

  it("a new project has no version, no files and no active run", async () => {
    const repo = new FakeRepo();
    repo.seedProject({ id: "p1", ownerId: "alice" });
    expect(await loadWorkspace(repo, "p1", "alice", now)).toMatchObject({
      project: { id: "p1" },
      messages: [],
      version: null,
      files: null,
      versions: [],
      activeRun: null,
    });
  });

  it("includes the current version's files and a running run", async () => {
    const repo = new FakeRepo();
    repo.seedProject({ id: "p1", ownerId: "alice" });
    repo.seedVersion("p1", { "index.html": "<p>old</p>" }, 2);
    repo.seedVersion("p1", { "index.html": "<p>x</p>" }, 3);
    await repo.startRun({
      runId: "r1",
      projectId: "p1",
      ownerId: "alice",
      ipHash: "h",
      trigger: "message",
      userMessage: null,
      now,
    });

    const workspace = await loadWorkspace(repo, "p1", "alice", now);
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
    repo.seedProject({ id: "p1", ownerId: "alice" });
    await repo.startRun({
      runId: "r1",
      projectId: "p1",
      ownerId: "alice",
      ipHash: "h",
      trigger: "message",
      userMessage: null,
      now,
    });
    const later = new Date(now.getTime() + 6 * 60 * 1000 + 1);
    expect((await loadWorkspace(repo, "p1", "alice", later))?.activeRun).toBeNull();
  });
});

describe("api errors", () => {
  it.each([
    ["validation_error", 400],
    ["not_found", 404],
    ["busy", 409],
    ["rate_limited", 429],
    ["internal", 500],
  ] as const)("%s answers %i in the common format", async (code, status) => {
    const response = jsonError(code, "说明");
    expect(response.status).toBe(status);
    expect(await response.clone().json()).toEqual({ error: { code, message: "说明" } });
    expect(await readApiError(response)).toEqual({ code, message: "说明" });
  });

  it("readApiError returns null for other bodies", async () => {
    expect(await readApiError(new Response("<html>Bad Gateway</html>", { status: 502 }))).toBeNull();
    expect(await readApiError(Response.json({ ok: true }))).toBeNull();
    expect(await readApiError(Response.json(null))).toBeNull();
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
