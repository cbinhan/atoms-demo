import { createProjectSchema } from "@/lib/agents/schemas";
import { jsonError } from "@/lib/api-error";
import { internalError, NO_IDENTITY_MESSAGE, readJson } from "@/lib/api-server";
import { getRepo } from "@/lib/db/repo";
import { getOwnerId } from "@/lib/identity";
import { provisionalTitle } from "@/lib/workspace";

const NO_STORE = { "Cache-Control": "no-store" };

/** Creates a project. The prompt becomes the first run, started by the client. */
export async function POST(request: Request) {
  const ownerId = await getOwnerId();
  if (!ownerId) return jsonError("validation_error", NO_IDENTITY_MESSAGE);

  const body = createProjectSchema.safeParse(await readJson(request));
  if (!body.success) return jsonError("validation_error", "请输入 1–4000 字的需求描述。");

  // Rate limit (SPEC §10): the check goes here in Step 6.

  try {
    const project = await getRepo().createProject({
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
