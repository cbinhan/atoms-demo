import { jsonError } from "@/lib/api-error";
import { internalError, isUuid, NOT_FOUND_MESSAGE } from "@/lib/api-server";
import { getRepo } from "@/lib/db/repo";
import { getOwnerId } from "@/lib/identity";

/** The project's versions without their files, newest first (SPEC §6.1). */
export async function GET(_request: Request, context: RouteContext<"/api/projects/[id]/versions">) {
  const { id } = await context.params;
  const ownerId = await getOwnerId();
  if (!ownerId || !isUuid(id)) return jsonError("not_found", NOT_FOUND_MESSAGE);

  try {
    const repo = getRepo();
    const project = await repo.getProjectForOwner(id, ownerId);
    if (!project) return jsonError("not_found", NOT_FOUND_MESSAGE);
    const versions = await repo.listVersions(project.id);
    return Response.json({ versions }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return internalError("versions.list", error);
  }
}
