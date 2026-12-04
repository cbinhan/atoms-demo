import { jsonError } from "@/lib/api-error";
import { internalError, isUuid, NOT_FOUND_MESSAGE } from "@/lib/api-server";
import { getRepo } from "@/lib/db/repo";
import { getOwnerId } from "@/lib/identity";
import { loadWorkspace } from "@/lib/workspace";

/** The project, its messages and its current version, for the owner only. */
export async function GET(_request: Request, context: RouteContext<"/api/projects/[id]">) {
  const { id } = await context.params;
  const ownerId = await getOwnerId();
  if (!ownerId || !isUuid(id)) return jsonError("not_found", NOT_FOUND_MESSAGE);

  try {
    const workspace = await loadWorkspace(getRepo(), id, ownerId);
    if (!workspace) return jsonError("not_found", NOT_FOUND_MESSAGE);
    return Response.json(workspace, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return internalError("projects.get", error);
  }
}
