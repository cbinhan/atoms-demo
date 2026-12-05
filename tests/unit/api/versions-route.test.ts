import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RestoreResultDTO, VersionDTO, VersionFilesDTO } from "@/lib/sse/events";

import { FakeRepo } from "../../helpers/fake-repo";

/** The version routes with an in-memory repo and a fixed identity. */

const env = vi.hoisted(() => ({ repo: null as unknown, ownerId: "owner-1" as string | null }));

vi.mock("@/lib/db/repo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/repo")>()),
  getRepo: () => env.repo,
}));
vi.mock("@/lib/identity", () => ({ getOwnerId: async () => env.ownerId }));

const list = await import("@/app/api/projects/[id]/versions/route");
const one = await import("@/app/api/projects/[id]/versions/[vid]/route");
const restore = await import("@/app/api/projects/[id]/versions/[vid]/restore/route");

const PROJECT_ID = "7b0f5a0e-58a5-4d4e-9d7c-2f6f3a1b9c10";
const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";
const MISSING = "33333333-3333-4333-8333-333333333333";

let repo: FakeRepo;

beforeEach(() => {
  repo = new FakeRepo();
  repo.seedProject({ id: PROJECT_ID, ownerId: "owner-1" });
  repo.seedVersion(PROJECT_ID, { "index.html": "<p>v1</p>" }, 1, V1);
  repo.seedVersion(PROJECT_ID, { "index.html": "<p>v2</p>" }, 2, V2);
  env.repo = repo;
  env.ownerId = "owner-1";
});

const url = (path: string) => `http://localhost/api/projects/${PROJECT_ID}${path}`;
const params = (vid?: string, id: string = PROJECT_ID) => ({
  params: Promise.resolve(vid === undefined ? { id } : { id, vid }),
});

describe("GET /api/projects/[id]/versions", () => {
  it("lists the versions without files, newest first", async () => {
    const response = await list.GET(new Request(url("/versions")), params() as never);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { versions: VersionDTO[] };
    expect(body.versions.map((v) => [v.id, v.number])).toEqual([
      [V2, 2],
      [V1, 1],
    ]);
    expect(JSON.stringify(body)).not.toContain("<p>");
  });

  it("answers 404 to someone else", async () => {
    env.ownerId = "owner-2";
    const response = await list.GET(new Request(url("/versions")), params() as never);
    expect(response.status).toBe(404);
  });
});

describe("GET /api/projects/[id]/versions/[vid]", () => {
  it("returns the version with its files", async () => {
    const response = await one.GET(new Request(url(`/versions/${V1}`)), params(V1) as never);
    expect(response.status).toBe(200);
    const body = (await response.json()) as VersionFilesDTO;
    expect(body.version).toMatchObject({ id: V1, number: 1 });
    expect(body.files).toEqual({ "index.html": "<p>v1</p>" });
  });

  it("answers 404 for a missing or malformed version, and to someone else", async () => {
    for (const vid of [MISSING, "not-a-uuid"]) {
      const response = await one.GET(new Request(url(`/versions/${vid}`)), params(vid) as never);
      expect(response.status).toBe(404);
    }
    env.ownerId = "owner-2";
    const response = await one.GET(new Request(url(`/versions/${V1}`)), params(V1) as never);
    expect(response.status).toBe(404);
  });
});

describe("POST /api/projects/[id]/versions/[vid]/restore", () => {
  const post = (vid: string) =>
    restore.POST(new Request(url(`/versions/${vid}/restore`), { method: "POST" }), params(vid) as never);

  it("creates a new current version with the old files", async () => {
    const response = await post(V1);
    expect(response.status).toBe(200);
    const body = (await response.json()) as RestoreResultDTO;
    expect(body.version).toMatchObject({ number: 3, source: "restore", summary: "恢复自 v1" });
    expect(body.files).toEqual({ "index.html": "<p>v1</p>" });
    expect(body.project.currentVersionId).toBe(body.version.id);
    expect(body.message).toMatchObject({ kind: "version", data: { number: 3, source: "restore" } });
    expect(repo.projects.get(PROJECT_ID)?.currentVersionId).toBe(body.version.id);
  });

  it("answers 409 busy while a run is going on, and changes nothing", async () => {
    await repo.startRun({
      runId: "run-1",
      projectId: PROJECT_ID,
      ownerId: "owner-1",
      ipHash: "hash",
      quota: null,
      trigger: "message",
      userMessage: null,
      now: new Date(),
    });
    const response = await post(V1);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("busy");
    expect(repo.versions.size).toBe(2);
  });

  it("answers 404 to someone else and for a missing version, and changes nothing", async () => {
    expect((await post(MISSING)).status).toBe(404);
    expect((await post("not-a-uuid")).status).toBe(404);
    env.ownerId = "owner-2";
    expect((await post(V1)).status).toBe(404);
    env.ownerId = null;
    expect((await post(V1)).status).toBe(404);
    expect(repo.versions.size).toBe(2);
  });
});
