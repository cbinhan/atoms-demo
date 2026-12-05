import "server-only";

import { mergePlan } from "@/lib/agents/plan";
import type { ProjectPlan } from "@/lib/agents/schemas";
import { isUniqueViolation, type NewMessage, type Repo, type VersionWithFiles } from "@/lib/db/repo";
import type { ProjectDTO, RestoreResultDTO } from "@/lib/sse/events";

/**
 * Restoring a version (SPEC §9). Versions are never changed or removed: a
 * restore copies the old snapshot into a new version and makes that current.
 * It is not a run and calls no model.
 */

export const RESTORE_BUSY_TEXT = "还有一次生成没有结束，请等它结束后再恢复。";
export const RESTORE_CONFLICT_TEXT = "刚刚有新版本产生，请稍后再试。";
export const VERSION_NOT_FOUND_TEXT = "这个版本不存在。";

export type RestoreOutcome =
  | { ok: true; result: RestoreResultDTO }
  | { ok: false; code: "not_found" | "busy"; message: string };

export type RestoreInput = {
  /** The project, already checked to belong to the caller. */
  project: ProjectDTO;
  versionId: string;
  now?: Date;
  newId?: () => string;
};

export const restoredSummary = (number: number) => `恢复自 v${number}`;

/**
 * The plan goes back with the files (SPEC §9): otherwise a requirement of an
 * undone edit stays in the plan, and the next edit adds it back. A version
 * stored before plans were kept per version has none: then the current plan
 * stays, with its file list synced to the restored files.
 */
function restoredPlan(source: VersionWithFiles, project: ProjectDTO): ProjectPlan {
  return mergePlan(source.plan ?? project.plan, null, Object.keys(source.files));
}

export async function restoreVersion(repo: Repo, input: RestoreInput): Promise<RestoreOutcome> {
  const { project } = input;
  const now = input.now ?? new Date();
  const newId = input.newId ?? (() => crypto.randomUUID());

  const source = await repo.getVersion(project.id, input.versionId);
  if (!source) return { ok: false, code: "not_found", message: VERSION_NOT_FOUND_TEXT };

  // A run in progress would commit on top of the files it started from and
  // undo the restore.
  if (await repo.getActiveRun(project.id, now)) {
    return { ok: false, code: "busy", message: RESTORE_BUSY_TEXT };
  }

  const versionId = newId();
  const number = await repo.nextVersionNumber(project.id);
  const summary = restoredSummary(source.version.number);
  const card: NewMessage = {
    id: newId(),
    projectId: project.id,
    runId: null,
    role: "system",
    agent: null,
    kind: "version",
    content: summary,
    data: { type: "version", versionId, number, source: "restore", restoredFrom: source.version.number },
    steps: null,
    meta: null,
    createdAt: now,
  };

  try {
    const committed = await repo.commitVersion({
      runId: null,
      projectId: project.id,
      version: {
        id: versionId,
        number,
        files: source.files,
        summary,
        source: "restore",
        // The snapshot is the same, and so is what the self-check found in it.
        issues: source.version.issues,
        createdAt: now,
      },
      plan: restoredPlan(source, project),
      messages: [card],
      totals: null,
    });
    return {
      ok: true,
      result: {
        version: committed.version,
        files: source.files,
        plan: committed.project.plan,
        project: committed.project,
        message: committed.messages[0],
      },
    };
  } catch (error) {
    // Another version took the number first (a second click, or a run that
    // started and finished in between).
    if (isUniqueViolation(error)) return { ok: false, code: "busy", message: RESTORE_CONFLICT_TEXT };
    throw error;
  }
}
