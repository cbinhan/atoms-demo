import { getQuotaLimits, internalError } from "@/lib/api-server";
import { getRepo } from "@/lib/db/repo";
import { getIpHash, getOwnerId } from "@/lib/identity";
import { toQuotaDTO, utcDayStart, type QuotaDTO } from "@/lib/ratelimit";

/** What this browser can still start today (SPEC §10): "今日剩余 N 次". */
export async function GET(request: Request) {
  // Reading the cookie makes this a request-time handler; it must stay
  // outside the try block, which would swallow the prerender bail-out.
  const ownerId = await getOwnerId();

  try {
    const now = new Date();
    const limits = getQuotaLimits();
    const usage = await getRepo().getQuotaUsage({
      ownerId,
      ipHash: getIpHash(request),
      since: utcDayStart(now),
      now,
    });
    const body: QuotaDTO = toQuotaDTO(usage, limits, now);
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return internalError("quota.get", error);
  }
}
