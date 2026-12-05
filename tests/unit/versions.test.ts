import { describe, expect, it } from "vitest";

import type { ProjectPlan } from "@/lib/agents/schemas";
import type { ProjectDTO } from "@/lib/sse/events";
import { restoreVersion, RESTORE_BUSY_TEXT, RESTORE_CONFLICT_TEXT } from "@/lib/versions";

import { FakeRepo } from "../helpers/fake-repo";

const V1_FILES = { "index.html": "<p>v1</p>", "js/old.js": "1;" };
const V2_FILES = { "index.html": "<p>v2</p>", "js/new.js": "2;" };

const V1_PLAN: ProjectPlan = {
  requirements: [{ id: "R1", text: "显示版本号" }],
  files: [
    { path: "index.html", purpose: "页面" },
    { path: "js/old.js", purpose: "旧逻辑" },
  ],
};

/** v2 added a requirement that a restore to v1 has to undo. */
const V2_PLAN: ProjectPlan = {
  requirements: [...V1_PLAN.requirements, { id: "R2", text: "主色改为绿色" }],
  files: [
    { path: "index.html", purpose: "页面" },
    { path: "js/new.js", purpose: "新逻辑" },
  ],
};

/**
 * v1 and v2, current v2. `snapshots: false` makes them versions stored
 * before plans were kept per version, with only the project's plan.
 */
async function projectWithTwoVersions({ snapshots = true } = {}) {
  const repo = new FakeRepo();
  const seeded = repo.seedProject();
  const v1 = repo.seedVersion(seeded.id, V1_FILES, 1, undefined, snapshots ? V1_PLAN : null);
  v1.issues = [{ kind: "syntax", message: "遗留问题", file: "js/old.js", line: 1 }];
  repo.seedVersion(seeded.id, V2_FILES, 2, undefined, snapshots ? V2_PLAN : null);
  if (!snapshots) (repo.projects.get(seeded.id) as ProjectDTO).plan = V2_PLAN;
  const project = (await repo.getProjectForOwner(seeded.id, "owner-1")) as ProjectDTO;
  return { repo, project, v1 };
}

const NOW = new Date("2026-06-02T09:00:00.000Z");
let ids = 0;
const newId = () => `restore-id-${++ids}`;

describe("restoreVersion", () => {
  it("copies the old snapshot into a new, current version and announces it in the chat", async () => {
    const { repo, project, v1 } = await projectWithTwoVersions();

    const outcome = await restoreVersion(repo, { project, versionId: v1.id, now: NOW, newId });
    if (!outcome.ok) throw new Error(outcome.message);
    const { version, files, plan, project: updated, message } = outcome.result;

    expect(version).toMatchObject({ number: 3, source: "restore", summary: "恢复自 v1" });
    expect(version.issues).toEqual([{ kind: "syntax", message: "遗留问题", file: "js/old.js", line: 1 }]);
    expect(files).toEqual(V1_FILES);
    expect(repo.versions.get(version.id)?.files).toEqual(V1_FILES);
    // Nothing is changed or removed: the old versions are still there.
    expect(repo.versions.size).toBe(3);
    expect(repo.versions.get(v1.id)?.files).toEqual(V1_FILES);

    expect(updated.currentVersionId).toBe(version.id);
    expect(repo.projects.get(project.id)?.currentVersionId).toBe(version.id);
    // The plan goes back with the files: v2's requirement is undone.
    expect(plan).toEqual(V1_PLAN);
    expect(updated.plan).toEqual(V1_PLAN);
    expect(repo.projects.get(project.id)?.plan).toEqual(V1_PLAN);
    expect(repo.versions.get(version.id)?.plan).toEqual(V1_PLAN);

    expect(message).toMatchObject({
      role: "system",
      kind: "version",
      runId: null,
      content: "恢复自 v1",
      data: { type: "version", versionId: version.id, number: 3, source: "restore", restoredFrom: 1 },
      createdAt: NOW.toISOString(),
    });
    expect(await repo.listMessages(project.id)).toEqual([message]);
    // Not a run.
    expect(repo.runs.size).toBe(0);
  });

  it("a version without a plan snapshot keeps the current plan, its file list synced", async () => {
    const { repo, project, v1 } = await projectWithTwoVersions({ snapshots: false });

    const outcome = await restoreVersion(repo, { project, versionId: v1.id, now: NOW, newId });
    if (!outcome.ok) throw new Error(outcome.message);

    const expected: ProjectPlan = {
      requirements: V2_PLAN.requirements,
      files: [
        { path: "index.html", purpose: "页面" },
        { path: "js/old.js", purpose: "" },
      ],
    };
    expect(outcome.result.plan).toEqual(expected);
    expect(repo.projects.get(project.id)?.plan).toEqual(expected);
    // From now on the restored version has a snapshot of its own.
    expect(repo.versions.get(outcome.result.version.id)?.plan).toEqual(expected);
  });

  it("restoring twice makes two versions with increasing numbers", async () => {
    const { repo, project, v1 } = await projectWithTwoVersions();
    await restoreVersion(repo, { project, versionId: v1.id, now: NOW, newId });
    const second = await restoreVersion(repo, { project, versionId: v1.id, now: NOW, newId });
    expect(second.ok && second.result.version.number).toBe(4);
  });

  it("is refused while a run is going on", async () => {
    const { repo, project, v1 } = await projectWithTwoVersions();
    await repo.startRun({
      runId: "run-1",
      projectId: project.id,
      ownerId: "owner-1",
      ipHash: "hash",
      quota: null,
      trigger: "message",
      userMessage: null,
      now: NOW,
    });

    const outcome = await restoreVersion(repo, { project, versionId: v1.id, now: NOW, newId });
    expect(outcome).toEqual({ ok: false, code: "busy", message: RESTORE_BUSY_TEXT });
    expect(repo.versions.size).toBe(2);
  });

  it("reports a version number taken in the meantime as busy", async () => {
    const { repo, project, v1 } = await projectWithTwoVersions();
    // Another version appears between reading the next number and committing.
    const original = repo.nextVersionNumber.bind(repo);
    repo.nextVersionNumber = async (projectId) => {
      const number = await original(projectId);
      repo.seedVersion(projectId, V2_FILES, number);
      return number;
    };
    const outcome = await restoreVersion(repo, { project, versionId: v1.id, now: NOW, newId });
    expect(outcome).toEqual({ ok: false, code: "busy", message: RESTORE_CONFLICT_TEXT });
  });

  it("does not find a version of another project", async () => {
    const { repo, project } = await projectWithTwoVersions();
    const other = repo.seedProject({ id: "project-2" });
    const foreign = repo.seedVersion(other.id, V1_FILES, 7);
    const outcome = await restoreVersion(repo, { project, versionId: foreign.id, now: NOW, newId });
    expect(outcome).toMatchObject({ ok: false, code: "not_found" });
  });
});
