import { jsonError } from "@/lib/api-error";
import { internalError, isUuid, NOT_FOUND_MESSAGE } from "@/lib/api-server";
import { getRepo, type Repo } from "@/lib/db/repo";
import { getOwnerId } from "@/lib/identity";
import { publishProject, unpublishProject } from "@/lib/publish";
import type { ProjectDTO, PublishResultDTO } from "@/lib/sse/events";

/** Publish, update and take offline (SPEC §9). Owner only. */

type Context = RouteContext<"/api/projects/[id]/publish">;

const NO_STORE = { "Cache-Control": "no-store" };

/** Runs `action` on the caller's project; 404 for anyone else (SPEC §4). */
async function withOwnedProject(
  context: Context,
  scope: string,
  action: (repo: Repo, project: ProjectDTO) => Promise<Response>,
): Promise<Response> {
  const { id } = await context.params;
  const ownerId = await getOwnerId();
  if (!ownerId || !isUuid(id)) return jsonError("not_found", NOT_FOUND_MESSAGE);

  try {
    const repo = getRepo();
    const project = await repo.getProjectForOwner(id, ownerId);
    if (!project) return jsonError("not_found", NOT_FOUND_MESSAGE);
    return await action(repo, project);
  } catch (error) {
    return internalError(scope, error);
  }
}

const ok = (project: ProjectDTO) => Response.json({ project } satisfies PublishResultDTO, { headers: NO_STORE });

/** Publishes the current version, or publishes a newer one under the same slug. */
export async function POST(_request: Request, context: Context) {
  return withOwnedProject(context, "projects.publish", async (repo, project) => {
    const outcome = await publishProject(repo, { project });
    return outcome.ok ? ok(outcome.project) : jsonError(outcome.code, outcome.message);
  });
}

/** Takes the project offline. Doing it twice is fine. */
export async function DELETE(_request: Request, context: Context) {
  return withOwnedProject(context, "projects.unpublish", async (repo, project) =>
    ok(await unpublishProject(repo, project)),
  );
}
