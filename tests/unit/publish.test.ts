import { beforeEach, describe, expect, it } from "vitest";

import {
  loadPublishedApp,
  MAX_SLUG_ATTEMPTS,
  NO_VERSION_TEXT,
  publishProject,
  unpublishProject,
} from "@/lib/publish";
import type { ProjectDTO } from "@/lib/sse/events";

import { FakeRepo } from "../helpers/fake-repo";

const NOW = new Date("2026-12-04T10:00:00.000Z");
const LATER = new Date("2026-12-04T11:00:00.000Z");

/** Hands out the given slugs in order and counts the calls. */
function slugs(...values: string[]) {
  let index = 0;
  const make = (title: string) => {
    make.titles.push(title);
    return values[Math.min(index++, values.length - 1)];
  };
  make.titles = [] as string[];
  return make;
}

let repo: FakeRepo;

beforeEach(() => {
  repo = new FakeRepo();
});

const project = async (id = "p1"): Promise<ProjectDTO> => {
  const found = await repo.getProjectForOwner(id, "owner-1");
  if (!found) throw new Error("no project");
  return found;
};

describe("publishProject", () => {
  it("publishes the current version under a new slug the first time", async () => {
    repo.seedProject({ id: "p1", title: "记账本" });
    repo.seedVersion("p1", { "index.html": "v1" }, 1, "v1");
    const makeSlug = slugs("app-aaaaaa");

    const outcome = await publishProject(repo, { project: await project(), now: NOW, makeSlug });
    expect(outcome).toMatchObject({
      ok: true,
      project: { slug: "app-aaaaaa", publishedVersionId: "v1", publishedAt: NOW.toISOString() },
    });
    expect(makeSlug.titles).toEqual(["记账本"]);
  });

  it("an update publishes the newer current version under the same slug", async () => {
    repo.seedProject({ id: "p1" });
    repo.seedVersion("p1", { "index.html": "v1" }, 1, "v1");
    await publishProject(repo, { project: await project(), now: NOW, makeSlug: slugs("app-aaaaaa") });
    repo.seedVersion("p1", { "index.html": "v2" }, 2, "v2");

    const makeSlug = slugs("app-bbbbbb");
    const outcome = await publishProject(repo, { project: await project(), now: LATER, makeSlug });
    expect(outcome).toMatchObject({
      ok: true,
      project: { slug: "app-aaaaaa", publishedVersionId: "v2", publishedAt: LATER.toISOString() },
    });
    expect(makeSlug.titles).toEqual([]);
  });

  it("keeps a slug the database already has, even if the caller read the project before", async () => {
    repo.seedProject({ id: "p1" });
    repo.seedVersion("p1", { "index.html": "v1" }, 1, "v1");
    const stale = await project();
    await publishProject(repo, { project: await project(), now: NOW, makeSlug: slugs("app-aaaaaa") });

    const outcome = await publishProject(repo, { project: stale, now: LATER, makeSlug: slugs("app-bbbbbb") });
    expect(outcome).toMatchObject({ ok: true, project: { slug: "app-aaaaaa" } });
  });

  it("refuses a project without a version, and changes nothing", async () => {
    repo.seedProject({ id: "p1" });
    const outcome = await publishProject(repo, { project: await project(), now: NOW });
    expect(outcome).toEqual({ ok: false, code: "validation_error", message: NO_VERSION_TEXT });
    expect(repo.projects.get("p1")).toMatchObject({ slug: null, publishedVersionId: null });
  });

  it("draws another slug when one is taken", async () => {
    repo.seedProject({ id: "other" });
    repo.seedVersion("other", { "index.html": "x" }, 1, "other-v1");
    await publishProject(repo, { project: await project("other"), now: NOW, makeSlug: slugs("app-aaaaaa") });
    repo.seedProject({ id: "p1" });
    repo.seedVersion("p1", { "index.html": "v1" }, 1, "v1");

    const makeSlug = slugs("app-aaaaaa", "app-bbbbbb");
    const outcome = await publishProject(repo, { project: await project(), now: NOW, makeSlug });
    expect(outcome).toMatchObject({ ok: true, project: { slug: "app-bbbbbb" } });
    expect(makeSlug.titles).toHaveLength(2);
  });

  it(`gives up after ${MAX_SLUG_ATTEMPTS} taken slugs`, async () => {
    repo.seedProject({ id: "other" });
    repo.seedVersion("other", { "index.html": "x" }, 1, "other-v1");
    await publishProject(repo, { project: await project("other"), now: NOW, makeSlug: slugs("app-aaaaaa") });
    repo.seedProject({ id: "p1" });
    repo.seedVersion("p1", { "index.html": "v1" }, 1, "v1");

    const makeSlug = slugs("app-aaaaaa");
    await expect(publishProject(repo, { project: await project(), now: NOW, makeSlug })).rejects.toThrow();
    expect(makeSlug.titles).toHaveLength(MAX_SLUG_ATTEMPTS);
    expect(repo.projects.get("p1")).toMatchObject({ slug: null, publishedVersionId: null });
  });

  it("passes other database errors on", async () => {
    repo.seedProject({ id: "p1" });
    repo.seedVersion("p1", { "index.html": "v1" }, 1, "v1");
    repo.failOn("publishProject");
    await expect(publishProject(repo, { project: await project(), now: NOW })).rejects.toThrow(/fake/);
    expect(repo.calls.filter((call) => call === "publishProject")).toHaveLength(1);
  });
});

describe("unpublishProject and loadPublishedApp", () => {
  beforeEach(async () => {
    repo.seedProject({ id: "p1", title: "记账本" });
    repo.seedVersion("p1", { "index.html": "v1" }, 1, "v1");
    await publishProject(repo, { project: await project(), now: NOW, makeSlug: slugs("app-aaaaaa") });
  });

  it("serves the published version, not the current one", async () => {
    repo.seedVersion("p1", { "index.html": "v2" }, 2, "v2");
    const app = await loadPublishedApp(repo, "app-aaaaaa");
    expect(app).toMatchObject({ slug: "app-aaaaaa", title: "记账本", version: { id: "v1", number: 1 } });
    expect(app?.files).toEqual({ "index.html": "v1" });
  });

  it("taking it offline keeps the slug, and a new publish reuses it", async () => {
    const offline = await unpublishProject(repo, await project());
    expect(offline).toMatchObject({ slug: "app-aaaaaa", publishedVersionId: null, publishedAt: null });
    expect(await loadPublishedApp(repo, "app-aaaaaa")).toBeNull();

    // Taking it offline twice is fine.
    expect(await unpublishProject(repo, await project())).toMatchObject({ publishedVersionId: null });

    const again = await publishProject(repo, { project: await project(), now: LATER, makeSlug: slugs("app-zzzzzz") });
    expect(again).toMatchObject({ ok: true, project: { slug: "app-aaaaaa", publishedVersionId: "v1" } });
    expect(await loadPublishedApp(repo, "app-aaaaaa")).not.toBeNull();
  });

  it("answers null for an unknown slug, and does not look up a malformed one", async () => {
    expect(await loadPublishedApp(repo, "app-zzzzzz")).toBeNull();
    const before = repo.calls.length;
    for (const slug of ["", "App-AAAAAA", "../x", "a".repeat(65)]) {
      expect(await loadPublishedApp(repo, slug)).toBeNull();
    }
    expect(repo.calls.length).toBe(before);
  });
});
