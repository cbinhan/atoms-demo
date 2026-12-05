/**
 * Daily quotas (SPEC §10): runs per anonymous id, runs per IP, and tokens for
 * the whole site, counted per natural day in UTC. Pure functions, shared by
 * the server (which decides) and the browser (which shows what is left), so
 * this module must stay free of server-only imports.
 *
 * The database applies the same rule again when it creates a run, under a
 * lock, so that requests sent at the same moment cannot all pass the check
 * (`repo.startRun`). Both sides read their thresholds from `QuotaLimits` and
 * count with the same usage query.
 */

export type QuotaLimits = {
  runsPerOwner: number;
  runsPerIp: number;
  dailyTokenBudget: number;
};

/** What has been used since the start of the current UTC day. */
export type QuotaUsage = {
  /** Runs started by this anonymous id. */
  ownerRuns: number;
  /** Runs started from this IP (by its hash). */
  ipRuns: number;
  /** Tokens (in + out) recorded by every run of the site. */
  tokens: number;
  /** Runs of the whole site still going on; their tokens are not recorded yet. */
  inFlightRuns: number;
};

export type QuotaBlock = "rate_limited" | "budget_exceeded";

export type QuotaCheck =
  | { ok: true; remaining: number }
  | { ok: false; code: QuotaBlock; message: string };

/** `GET /api/quota`. */
export type QuotaDTO = {
  /** Runs this browser can still start today. */
  remaining: number;
  /** Why nothing can be started, or null. */
  blocked: QuotaBlock | null;
  /** The next UTC midnight, as an ISO string. */
  resetsAt: string;
};

/**
 * Tokens set aside for every run still going on. A run records its tokens
 * when it ends, so without this a burst of runs started together would all
 * see the budget as it was before any of them. Alex may write up to 20k
 * tokens and reads a few thousand.
 */
export const IN_FLIGHT_TOKEN_RESERVE = 30_000;

/** UTC midnight is 08:00 in Beijing, which is what most users will read. */
export const RATE_LIMITED_TEXT = "今日体验次数已用完，明天再来吧（每天北京时间 8:00 重置）。";
export const BUDGET_EXCEEDED_TEXT = "今天的全站体验额度已经用完，明天再来吧（每天北京时间 8:00 重置）。";

const DAY_MS = 24 * 60 * 60 * 1000;

export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function nextUtcDayStart(now: Date): Date {
  return new Date(utcDayStart(now).getTime() + DAY_MS);
}

/** Whole seconds until the quota resets, at least 1: a `Retry-After` value. */
export function secondsUntilReset(now: Date): number {
  return Math.max(1, Math.ceil((nextUtcDayStart(now).getTime() - now.getTime()) / 1000));
}

export function quotaLimitsFrom(env: {
  RATE_LIMIT_RUNS_PER_DAY: number;
  RATE_LIMIT_RUNS_PER_IP_PER_DAY: number;
  GLOBAL_DAILY_TOKEN_BUDGET: number;
}): QuotaLimits {
  return {
    runsPerOwner: env.RATE_LIMIT_RUNS_PER_DAY,
    runsPerIp: env.RATE_LIMIT_RUNS_PER_IP_PER_DAY,
    dailyTokenBudget: env.GLOBAL_DAILY_TOKEN_BUDGET,
  };
}

/** Tokens counted against the budget: recorded ones plus the reserve for runs going on. */
export function committedTokens(usage: QuotaUsage): number {
  return usage.tokens + usage.inFlightRuns * IN_FLIGHT_TOKEN_RESERVE;
}

/** Runs this browser can still start today by its own limits, ignoring the budget. */
function personalRemaining(usage: QuotaUsage, limits: QuotaLimits): number {
  return Math.max(0, Math.min(limits.runsPerOwner - usage.ownerRuns, limits.runsPerIp - usage.ipRuns));
}

/**
 * Whether one more run may start. The personal limits come first: someone
 * who has used up their runs is told so, whatever the budget. The anonymous
 * id and the IP share one message, so the answer does not reveal which of
 * the two ran out.
 */
export function checkQuota(usage: QuotaUsage, limits: QuotaLimits): QuotaCheck {
  const remaining = personalRemaining(usage, limits);
  if (remaining === 0) return { ok: false, code: "rate_limited", message: RATE_LIMITED_TEXT };
  if (committedTokens(usage) >= limits.dailyTokenBudget) {
    return { ok: false, code: "budget_exceeded", message: BUDGET_EXCEEDED_TEXT };
  }
  return { ok: true, remaining };
}

/** Runs that can still start today: 0 whenever a run would be refused. */
export function remainingRuns(usage: QuotaUsage, limits: QuotaLimits): number {
  const check = checkQuota(usage, limits);
  return check.ok ? check.remaining : 0;
}

export function toQuotaDTO(usage: QuotaUsage, limits: QuotaLimits, now: Date): QuotaDTO {
  const check = checkQuota(usage, limits);
  return {
    remaining: check.ok ? check.remaining : 0,
    blocked: check.ok ? null : check.code,
    resetsAt: nextUtcDayStart(now).toISOString(),
  };
}

/** The line under an input box: what is left, or why nothing is. */
export function quotaHint(quota: QuotaDTO): string {
  if (quota.blocked === "budget_exceeded") return BUDGET_EXCEEDED_TEXT;
  if (quota.blocked === "rate_limited" || quota.remaining === 0) return RATE_LIMITED_TEXT;
  return `今日剩余 ${quota.remaining} 次`;
}
