import { createProjectSchema } from "@/lib/agents/schemas";
import { jsonError } from "@/lib/api-error";
import { checkRunQuota, internalError, NO_IDENTITY_MESSAGE, readJson } from "@/lib/api-server";
import { getRepo } from "@/lib/db/repo";
import { getIpHash, getOwnerId } from "@/lib/identity";
import { provisionalTitle } from "@/lib/workspace";

const NO_STORE = { "Cache-Control": "no-store" };

/** Creates a project. The prompt becomes the first run, started by the client. */
export async function POST(request: Request) {
  const ownerId = await getOwnerId();
  if (!ownerId) return jsonError("validation_error", NO_IDENTITY_MESSAGE);

  const body = createProjectSchema.safeParse(await readJson(request));
  if (!body.success) return jsonError("validation_error", "请输入 1–4000 字的需求描述。");

  try {
    const repo = getRepo();
    // A project exists to be generated. Creating one uses no run, but with
    // none left today it would only open a workspace that cannot generate.
    const quota = await checkRunQuota(repo, {
      ownerId,
      ipHash: getIpHash(request),
      now: new Date(),
      route: "projects",
    });
    if (!quota.ok) return quota.response;

    const project = await repo.createProject({
      id: crypto.randomUUID(),
      ownerId,
      title: provisionalTitle(body.data.prompt),
    });
    return Response.json({ id: project.id }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return internalError("projects.create", error);
  }
}

/** The projects created in this browser. */
export async function GET() {
  // Reading the cookie makes this a request-time handler; it must stay
  // outside the try block, which would swallow the prerender bail-out.
  const ownerId = await getOwnerId();
  if (!ownerId) return Response.json({ projects: [] }, { headers: NO_STORE });

  try {
    const projects = await getRepo().listProjects(ownerId);
    return Response.json({ projects }, { headers: NO_STORE });
  } catch (error) {
    return internalError("projects.list", error);
  }
}
