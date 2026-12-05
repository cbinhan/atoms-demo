import "server-only";

import { findOwnedProject } from "@/lib/api-server";
import type { Repo } from "@/lib/db/repo";
import type { WorkspaceDTO } from "@/lib/sse/events";
import { collapseWhitespace, truncateChars } from "@/lib/text";

const PROVISIONAL_TITLE_CHARS = 20;

/** A project's name until Mike gives it one: the start of the first prompt. */
export function provisionalTitle(prompt: string): string {
  return truncateChars(collapseWhitespace(prompt), PROVISIONAL_TITLE_CHARS, "…");
}

/**
 * Everything the workspace shows, for the project's owner only. Null when
 * the project does not exist or belongs to someone else: callers must not
 * reveal which (SPEC §4).
 *
 * A run of this project that died without a word (SPEC §3) is failed first,
 * so that its error card, with a retry, is part of what the owner sees on
 * coming back.
 */
export async function loadWorkspace(
  repo: Repo,
  projectId: string,
  ownerId: string | null,
  now: Date = new Date(),
): Promise<WorkspaceDTO | null> {
  const project = await findOwnedProject(repo, projectId, ownerId);
  if (!project) return null;

  await repo.sweepZombieRuns({ now, projectId: project.id });
  const [messages, current, versions, activeRun] = await Promise.all([
    repo.listMessages(projectId),
    project.currentVersionId ? repo.getVersion(projectId, project.currentVersionId) : null,
    repo.listVersions(projectId),
    repo.getActiveRun(projectId, now),
  ]);
  return {
    project,
    messages,
    version: current?.version ?? null,
    files: current?.files ?? null,
    versions,
    activeRun,
  };
}
