import { jsonError } from "@/lib/api-error";
import { internalError, isUuid, NOT_FOUND_MESSAGE } from "@/lib/api-server";
import { getRepo } from "@/lib/db/repo";
import { getOwnerId } from "@/lib/identity";
import type { VersionFilesDTO } from "@/lib/sse/events";
import { VERSION_NOT_FOUND_TEXT } from "@/lib/versions";

/** One version with its files, for the read-only view (SPEC §6.1, §9). */
export async function GET(_request: Request, context: RouteContext<"/api/projects/[id]/versions/[vid]">) {
  const { id, vid } = await context.params;
  const ownerId = await getOwnerId();
  if (!ownerId || !isUuid(id)) return jsonError("not_found", NOT_FOUND_MESSAGE);

  try {
    const repo = getRepo();
    const project = await repo.getProjectForOwner(id, ownerId);
    if (!project) return jsonError("not_found", NOT_FOUND_MESSAGE);
    const found = isUuid(vid) ? await repo.getVersion(project.id, vid) : null;
    if (!found) return jsonError("not_found", VERSION_NOT_FOUND_TEXT);
    const body: VersionFilesDTO = found;
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return internalError("versions.get", error);
  }
}
