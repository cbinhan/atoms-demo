import { jsonError } from "@/lib/api-error";
import { internalError, isUuid, NOT_FOUND_MESSAGE } from "@/lib/api-server";
import { getRepo } from "@/lib/db/repo";
import { getOwnerId } from "@/lib/identity";
import { restoreVersion, VERSION_NOT_FOUND_TEXT } from "@/lib/versions";

/** Copies an old version into a new, current one (SPEC §9). Owner only. */
export async function POST(
  _request: Request,
  context: RouteContext<"/api/projects/[id]/versions/[vid]/restore">,
) {
  const { id, vid } = await context.params;
  const ownerId = await getOwnerId();
  if (!ownerId || !isUuid(id)) return jsonError("not_found", NOT_FOUND_MESSAGE);

  try {
    const repo = getRepo();
    const project = await repo.getProjectForOwner(id, ownerId);
    if (!project) return jsonError("not_found", NOT_FOUND_MESSAGE);
    if (!isUuid(vid)) return jsonError("not_found", VERSION_NOT_FOUND_TEXT);

    const outcome = await restoreVersion(repo, { project, versionId: vid });
    if (!outcome.ok) return jsonError(outcome.code, outcome.message);
    return Response.json(outcome.result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return internalError("versions.restore", error);
  }
}
