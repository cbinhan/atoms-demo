import { after } from "next/server";

import { fixRequestText } from "@/lib/agents/fix-request";
import { executeRun } from "@/lib/agents/orchestrator";
import { runRequestSchema } from "@/lib/agents/schemas";
import { jsonError } from "@/lib/api-error";
import {
  checkRunQuota,
  findOwnedProject,
  internalError,
  isUuid,
  NO_IDENTITY_MESSAGE,
  NOT_FOUND_MESSAGE,
  quotaError,
  readJson,
} from "@/lib/api-server";
import { getRepo, type NewMessage } from "@/lib/db/repo";
import { getIpHash, getOwnerId } from "@/lib/identity";
import { getLlm } from "@/lib/llm/provider";
import { checkQuota, RATE_LIMITED_TEXT } from "@/lib/ratelimit";
import { createRunSignal } from "@/lib/run-signal";
import { createSseStream, SSE_HEADERS } from "@/lib/sse/server";

/** Hobby plan limit (SPEC §6.1). The run stops itself earlier, see below. */
export const maxDuration = 300;

/** Leaves time to store the outcome before the platform ends the function. */
const SOFT_TIMEOUT_MS = 280_000;

/** Starts a run and streams its events (SPEC §6.2, §6.3). */
export async function POST(request: Request, context: RouteContext<"/api/projects/[id]/runs">) {
  const { id } = await context.params;

  // 1. Validate.
  const ownerId = await getOwnerId();
  if (!ownerId) return jsonError("validation_error", NO_IDENTITY_MESSAGE);
  if (!isUuid(id)) return jsonError("not_found", NOT_FOUND_MESSAGE);
  const body = runRequestSchema.safeParse(await readJson(request));
  if (!body.success) return jsonError("validation_error", "消息不能为空，也不能超过 4000 字。");
  const runRequest = body.data;

  let started;
  let run;
  try {
    const repo = getRepo();

    // 2. Ownership. 404 either way, so that ids cannot be probed.
    const project = await findOwnedProject(repo, id, ownerId);
    if (!project) return jsonError("not_found", NOT_FOUND_MESSAGE);

    // 3. Quota (SPEC §10). Checked here to answer with the right reason, and
    // again by the database when the run is inserted (see `startRun`).
    const startedAt = Date.now();
    const now = new Date(startedAt);
    const ipHash = getIpHash(request);
    const quota = await checkRunQuota(repo, { ownerId, ipHash, now, route: "runs" });
    if (!quota.ok) return quota.response;

    // Whatever can fail is done before the run exists, so that a failure
    // cannot leave a run behind that blocks the project.
    const llm = getLlm();
    const runId = crypto.randomUUID();
    // A fix request has no typed message; it is shown as one written from
    // its issues, so the chat says what was asked for.
    const userMessage: NewMessage = {
      id: crypto.randomUUID(),
      projectId: project.id,
      runId,
      role: "user",
      agent: null,
      kind: "text",
      content:
        runRequest.trigger === "message"
          ? runRequest.message
          : fixRequestText(runRequest.issues, runRequest.message),
      data: null,
      steps: null,
      meta: null,
      createdAt: now,
    };

    // 4 + 5. One running run per project, within the quota; the run and the
    // user's message are stored together.
    started = await repo.startRun({
      runId,
      projectId: project.id,
      ownerId,
      ipHash,
      trigger: runRequest.trigger,
      userMessage,
      now,
      quota: quota.guard,
    });
    if (!started.ok) {
      if (started.reason === "busy") return jsonError("busy", "上一次生成还没有结束，请稍等片刻再试。");
      // A concurrent request took the last run between the check and the
      // insert. Count again to tell which limit it was.
      const usage = await repo.getQuotaUsage({ ownerId, ipHash, since: quota.guard.since, now });
      const recheck = checkQuota(usage, quota.guard.limits);
      const block = recheck.ok ? { code: "rate_limited" as const, message: RATE_LIMITED_TEXT } : recheck;
      return quotaError(block, { route: "runs", now });
    }

    run = { repo, llm, project, runId, startedAt, userMessage: started.userMessage };
  } catch (error) {
    return internalError("runs.start", error);
  }

  // The run stops when the client goes away (the request is aborted or the
  // response stream is cancelled) and when the soft timeout fires.
  const runSignal = createRunSignal(request, SOFT_TIMEOUT_MS);
  const sse = createSseStream({ onCancel: runSignal.cancel });

  // 6–8. `executeRun` never rejects and always stores the final status.
  const finished = executeRun(
    {
      runId: run.runId,
      project: run.project,
      request: runRequest,
      userMessage: run.userMessage,
    },
    {
      llm: run.llm,
      repo: run.repo,
      emit: sse.emit,
      signal: runSignal.signal,
      deadline: run.startedAt + SOFT_TIMEOUT_MS,
    },
  ).finally(() => {
    // Until here this closure keeps `runSignal`, and with it the request,
    // alive: that is what lets a disconnect reach the run at any time.
    runSignal.dispose();
    sse.close();
  });

  // When the client disconnects, the platform (Vercel with request
  // cancellation enabled) may end the function at once: only work handed to
  // `after`, which is `waitUntil` there, is sure to finish. The run's promise
  // covers everything that has to be stored, including the "cancelled" status
  // that frees the project for the next message. The promise itself is passed,
  // not a callback: it is registered now, not when the response has closed.
  after(finished);

  return new Response(sse.stream, { headers: SSE_HEADERS });
}
