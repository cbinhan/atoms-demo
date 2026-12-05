import { describe, expect, it } from "vitest";

import {
  BUDGET_EXCEEDED_TEXT,
  chargedRuns,
  checkQuota,
  committedTokens,
  IN_FLIGHT_TOKEN_RESERVE,
  nextUtcDayStart,
  quotaHint,
  quotaLimitsFrom,
  isRefundableRun,
  RATE_LIMITED_TEXT,
  REFUNDS_PER_DAY,
  remainingRuns,
  secondsUntilReset,
  toQuotaDTO,
  utcDayStart,
  type QuotaLimits,
  type QuotaUsage,
} from "@/lib/ratelimit";

const LIMITS: QuotaLimits = { runsPerOwner: 30, runsPerIp: 60, dailyTokenBudget: 3_000_000 };
const usage = (fields: Partial<QuotaUsage> = {}): QuotaUsage => ({
  ownerRuns: 0,
  ipRuns: 0,
  tokens: 0,
  inFlightRuns: 0,
  ...fields,
});

describe("quota day", () => {
  it("is the natural day in UTC", () => {
    // 07:59 in Beijing on Dec 5 is still Dec 4 in UTC.
    const now = new Date("2026-12-04T23:59:59.999Z");
    expect(utcDayStart(now).toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(nextUtcDayStart(now).toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(utcDayStart(new Date("2026-12-05T00:00:00.000Z")).toISOString()).toBe("2026-12-05T00:00:00.000Z");
  });

  it("Retry-After counts whole seconds to the reset, at least 1", () => {
    expect(secondsUntilReset(new Date("2026-12-04T23:59:00.000Z"))).toBe(60);
    expect(secondsUntilReset(new Date("2026-12-04T23:59:59.999Z"))).toBe(1);
    expect(secondsUntilReset(new Date("2026-12-04T00:00:00.000Z"))).toBe(24 * 60 * 60);
  });
});

describe("checkQuota", () => {
  it("allows a run and says how many are left, the smaller of browser and IP", () => {
    expect(checkQuota(usage(), LIMITS)).toEqual({ ok: true, remaining: 30 });
    expect(checkQuota(usage({ ownerRuns: 4, ipRuns: 4 }), LIMITS)).toEqual({ ok: true, remaining: 26 });
    expect(checkQuota(usage({ ownerRuns: 1, ipRuns: 55 }), LIMITS)).toEqual({ ok: true, remaining: 5 });
  });

  it("refuses at the browser's limit and at the IP's, with one message for both", () => {
    const refused = { ok: false, code: "rate_limited", message: RATE_LIMITED_TEXT };
    expect(checkQuota(usage({ ownerRuns: 30, ipRuns: 30 }), LIMITS)).toEqual(refused);
    expect(checkQuota(usage({ ownerRuns: 2, ipRuns: 60 }), LIMITS)).toEqual(refused);
    // Over the limit (it was lowered during the day) is still refused, never negative.
    expect(checkQuota(usage({ ownerRuns: 99 }), LIMITS)).toEqual(refused);
    expect(remainingRuns(usage({ ownerRuns: 99 }), LIMITS)).toBe(0);
  });

  it("refuses once the site's tokens reach the budget", () => {
    const refused = { ok: false, code: "budget_exceeded", message: BUDGET_EXCEEDED_TEXT };
    expect(checkQuota(usage({ tokens: 2_999_999 }), LIMITS).ok).toBe(true);
    expect(checkQuota(usage({ tokens: 3_000_000 }), LIMITS)).toEqual(refused);
  });

  it("sets tokens aside for runs still going on", () => {
    const busy = usage({ tokens: 3_000_000 - 2 * IN_FLIGHT_TOKEN_RESERVE, inFlightRuns: 1 });
    expect(committedTokens(busy)).toBe(3_000_000 - IN_FLIGHT_TOKEN_RESERVE);
    expect(checkQuota(busy, LIMITS).ok).toBe(true);
    expect(checkQuota({ ...busy, inFlightRuns: 2 }, LIMITS)).toMatchObject({ code: "budget_exceeded" });
  });

  it("names the personal limit first when both are reached", () => {
    expect(checkQuota(usage({ ownerRuns: 30, tokens: 5_000_000 }), LIMITS)).toMatchObject({ code: "rate_limited" });
  });

  it("has nothing left when the budget is gone, even with runs to spare", () => {
    expect(remainingRuns(usage({ tokens: 3_000_000 }), LIMITS)).toBe(0);
  });
});

describe("quota for the browser", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");

  it("toQuotaDTO carries what is left, why nothing is, and the reset", () => {
    expect(toQuotaDTO(usage({ ownerRuns: 28 }), LIMITS, now)).toEqual({
      remaining: 2,
      blocked: null,
      resetsAt: "2026-12-05T00:00:00.000Z",
    });
    expect(toQuotaDTO(usage({ tokens: 3_000_000 }), LIMITS, now)).toMatchObject({
      remaining: 0,
      blocked: "budget_exceeded",
    });
  });

  it("quotaHint is the line under the input box", () => {
    const resetsAt = "2026-12-05T00:00:00.000Z";
    expect(quotaHint({ remaining: 3, blocked: null, resetsAt })).toBe("今日剩余 3 次");
    expect(quotaHint({ remaining: 0, blocked: "rate_limited", resetsAt })).toBe(RATE_LIMITED_TEXT);
    expect(quotaHint({ remaining: 0, blocked: "budget_exceeded", resetsAt })).toBe(BUDGET_EXCEEDED_TEXT);
    expect(quotaHint({ remaining: 0, blocked: null, resetsAt })).toBe(RATE_LIMITED_TEXT);
  });

  it("the reset is 8:00 in Beijing, as the messages say", () => {
    const reset = nextUtcDayStart(now);
    const beijing = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" });
    expect(beijing.format(reset)).toBe("08:00");
    expect(RATE_LIMITED_TEXT).toContain("北京时间 8:00");
  });
});

describe("quotaLimitsFrom", () => {
  it("reads the three thresholds of SPEC §2.3", () => {
    expect(
      quotaLimitsFrom({
        RATE_LIMIT_RUNS_PER_DAY: 2,
        RATE_LIMIT_RUNS_PER_IP_PER_DAY: 5,
        GLOBAL_DAILY_TOKEN_BUDGET: 100,
      }),
    ).toEqual({ runsPerOwner: 2, runsPerIp: 5, dailyTokenBudget: 100 });
  });
});

describe("runs given back", () => {
  const run = (status: "running" | "succeeded" | "failed" | "cancelled", versionId: string | null = null, stale = false) => ({
    status,
    versionId,
    stale,
  });

  it("gives back a run that failed without producing a version", () => {
    // Before Mike answered, after Mike's plan, or with Alex half way: no version either way.
    expect(isRefundableRun(run("failed"))).toBe(true);
  });

  it("gives back a run left running past the zombie window, which the next sweep fails", () => {
    expect(isRefundableRun(run("running", null, true))).toBe(true);
    expect(isRefundableRun(run("running", null, false))).toBe(false);
  });

  it("charges a run the user stopped, one that succeeded, and one that produced a version", () => {
    expect(isRefundableRun(run("cancelled"))).toBe(false);
    expect(isRefundableRun(run("succeeded"))).toBe(false); // e.g. Mike answered a question
    expect(isRefundableRun(run("succeeded", "v1"))).toBe(false);
    expect(isRefundableRun(run("failed", "v1"))).toBe(false);
  });

  it("gives back at most REFUNDS_PER_DAY runs a day", () => {
    expect(REFUNDS_PER_DAY).toBe(3);
    expect(chargedRuns(5, 0)).toBe(5);
    expect(chargedRuns(5, 2)).toBe(3);
    expect(chargedRuns(5, 3)).toBe(2);
    expect(chargedRuns(5, 5)).toBe(2);
    expect(chargedRuns(0, 0)).toBe(0);
  });
});
