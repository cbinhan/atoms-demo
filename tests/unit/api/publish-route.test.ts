import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PublishResultDTO } from "@/lib/sse/events";

import { FakeRepo } from "../../helpers/fake-repo";

/** The publish route with an in-memory repo and a fixed identity. */

const env = vi.hoisted(() => ({ repo: null as unknown, ownerId: "owner-1" as string | null }));

vi.mock("@/lib/db/repo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/repo")>()),
  getRepo: () => env.repo,
}));
vi.mock("@/lib/identity", () => ({ getOwnerId: async () => env.ownerId }));

const route = await import("@/app/api/projects/[id]/publish/route");

const PROJECT_ID = "7b0f5a0e-58a5-4d4e-9d7c-2f6f3a1b9c10";
const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";

let repo: FakeRepo;

beforeEach(() => {
  repo = new FakeRepo();
  repo.seedProject({ id: PROJECT_ID, ownerId: "owner-1", title: "Pomodoro Timer" });
  repo.seedVersion(PROJECT_ID, { "index.html": "<p>v1</p>" }, 1, V1);
  env.repo = repo;
  env.ownerId = "owner-1";
});

const call = (method: "POST" | "DELETE", id: string = PROJECT_ID) =>
  route[method](new Request(`http://localhost/api/projects/${id}/publish`, { method }), {
    params: Promise.resolve({ id }),
  } as never);

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

describe("POST /api/projects/[id]/publish", () => {
  it("publishes the current version under a new slug", async () => {
    const response = await call("POST");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const { project } = (await response.json()) as PublishResultDTO;
    expect(project.slug).toMatch(/^pomodoro-timer-[0-9a-z]{6}$/);
    expect(project.publishedVersionId).toBe(V1);
    expect(project.publishedAt).not.toBeNull();
    expect(JSON.stringify(project)).not.toContain("owner-1");
  });

  it("an update publishes the newer version and keeps the slug", async () => {
    const first = ((await (await call("POST")).json()) as PublishResultDTO).project;
    repo.seedVersion(PROJECT_ID, { "index.html": "<p>v2</p>" }, 2, V2);
    const second = ((await (await call("POST")).json()) as PublishResultDTO).project;
    expect(second.slug).toBe(first.slug);
    expect(second.publishedVersionId).toBe(V2);
  });

  it("answers 400 when there is no version yet", async () => {
    const empty = "33333333-3333-4333-8333-333333333333";
    repo.seedProject({ id: empty, ownerId: "owner-1" });
    const response = await call("POST", empty);
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("validation_error");
    expect(repo.projects.get(empty)?.slug).toBeNull();
  });

  it("answers 404 to someone else, without a cookie and for a malformed id, and changes nothing", async () => {
    env.ownerId = "owner-2";
    expect((await call("POST")).status).toBe(404);
    env.ownerId = null;
    expect((await call("POST")).status).toBe(404);
    env.ownerId = "owner-1";
    const response = await call("POST", "not-a-uuid");
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe("not_found");
    expect(repo.projects.get(PROJECT_ID)).toMatchObject({ slug: null, publishedVersionId: null });
  });

  it("answers 500 when the database fails", async () => {
    repo.failOn("publishProject");
    const response = await call("POST");
    expect(response.status).toBe(500);
    expect(await errorCode(response)).toBe("internal");
  });
});

describe("DELETE /api/projects/[id]/publish", () => {
  it("takes the project offline and keeps the slug; twice is fine", async () => {
    const { slug } = ((await (await call("POST")).json()) as PublishResultDTO).project;
    for (let i = 0; i < 2; i++) {
      const response = await call("DELETE");
      expect(response.status).toBe(200);
      const { project } = (await response.json()) as PublishResultDTO;
      expect(project).toMatchObject({ slug, publishedVersionId: null, publishedAt: null });
    }
    expect(await repo.getPublishedApp(slug ?? "")).toBeNull();
  });

  it("answers 404 to someone else and changes nothing", async () => {
    await call("POST");
    env.ownerId = "owner-2";
    expect((await call("DELETE")).status).toBe(404);
    env.ownerId = null;
    expect((await call("DELETE")).status).toBe(404);
    expect(repo.projects.get(PROJECT_ID)?.publishedVersionId).toBe(V1);
  });
});
