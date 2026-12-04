import "server-only";

import { createHash } from "node:crypto";
import { cookies } from "next/headers";

import { AID_COOKIE, isValidAid } from "@/lib/aid";
import { getEnv } from "@/lib/env";

/** Anonymous owner id from the `atoms_aid` cookie, or null if absent/invalid. */
export async function getOwnerId(): Promise<string | null> {
  const store = await cookies();
  const value = store.get(AID_COOKIE)?.value;
  return isValidAid(value) ? value : null;
}

/** First hop of `x-forwarded-for`, or "unknown" when the header is missing. */
export function parseClientIp(forwardedFor: string | null): string {
  const first = forwardedFor?.split(",")[0]?.trim();
  return first ? first : "unknown";
}

/** sha256(salt + ip) as hex. Raw IPs are never stored (SPEC §4). */
export function hashIp(ip: string, salt: string): string {
  return createHash("sha256").update(salt + ip).digest("hex");
}

export function getIpHash(request: Request): string {
  const ip = parseClientIp(request.headers.get("x-forwarded-for"));
  return hashIp(ip, getEnv().IP_HASH_SALT);
}
