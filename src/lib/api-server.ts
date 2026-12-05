import "server-only";

import { z } from "zod";

import { jsonError } from "@/lib/api-error";
import type { Repo, RunQuotaGuard } from "@/lib/db/repo";
import { getEnv } from "@/lib/env";
import {
  checkQuota,
  quotaLimitsFrom,
  secondsUntilReset,
  utcDayStart,
  type QuotaBlock,
  type QuotaLimits,
} from "@/lib/ratelimit";
import { describeErrorForLog } from "@/lib/redact";
import type { ProjectDTO } from "@/lib/sse/events";

/** Helpers shared by the route handlers. */

export const NOT_FOUND_MESSAGE = "这个项目不存在，或仅创建者可见。";
export const NO_IDENTITY_MESSAGE = "无法识别当前浏览器，请允许 Cookie 后刷新页面再试。";

const uuid = z.uuid();

export function isUuid(value: string): boolean {
  return uuid.safeParse(value).success;
}

/** The request body as JSON, or undefined if it is missing or malformed. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** Logs an unexpected error without credentials, and answers 500. */
export function internalError(scope: string, error: unknown): Response {
  console.error(`[${scope}] ${describeErrorForLog(error)}`);
  return jsonError("internal", "服务器出错了，请稍后重试。");
}

// ---------------------------------------------------------------------------
// Ownership (SPEC §4)
// ---------------------------------------------------------------------------

/**
 * The project, if the caller owns it; null otherwise. Every route that reads
 * or writes one project goes through here, and answers null with the same
 * 404, so a stranger cannot tell "not yours" from "does not exist". A
 * missing identity or a malformed id never reaches the database.
 */
export async function findOwnedProject(
  repo: Pick<Repo, "getProjectForOwner">,
  projectId: string,
  ownerId: string | null,
): Promise<ProjectDTO | null> {
  if (!ownerId || !isUuid(projectId)) return null;
  return repo.getProjectForOwner(projectId, ownerId);
}

// ---------------------------------------------------------------------------
// Quota (SPEC §10)
// ---------------------------------------------------------------------------

export function getQuotaLimits(): QuotaLimits {
  return quotaLimitsFrom(getEnv());
}

/** 429 with the reason in the API's error format and a `Retry-After` until the reset. */
export function quotaError(
  block: { code: QuotaBlock; message: string },
  context: { route: string; now: Date },
): Response {
  // No identity and no IP in the line: the code and the route are enough
  // to see that limits are being hit.
  console.log(JSON.stringify({ event: "quota", code: block.code, route: context.route }));
  return jsonError(block.code, block.message, {
    headers: { "Retry-After": String(secondsUntilReset(context.now)) },
  });
}

export type RunQuotaCheck = { ok: true; guard: RunQuotaGuard } | { ok: false; response: Response };

/**
 * Whether the caller may start one more run today. On success the guard goes
 * to `repo.startRun`, which applies the same limits again at the insert.
 */
export async function checkRunQuota(
  repo: Pick<Repo, "getQuotaUsage">,
  input: { ownerId: string | null; ipHash: string; now: Date; route: string },
): Promise<RunQuotaCheck> {
  const limits = getQuotaLimits();
  const since = utcDayStart(input.now);
  const usage = await repo.getQuotaUsage({ ...input, since });
  const check = checkQuota(usage, limits);
  if (!check.ok) return { ok: false, response: quotaError(check, input) };
  return { ok: true, guard: { limits, since } };
}
