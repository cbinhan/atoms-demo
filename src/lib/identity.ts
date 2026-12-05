import "server-only";

import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { cookies } from "next/headers";

import { AID_COOKIE, isValidAid } from "@/lib/aid";
import { getEnv } from "@/lib/env";

/** Anonymous owner id from the `atoms_aid` cookie, or null if absent/invalid. */
export async function getOwnerId(): Promise<string | null> {
  const store = await cookies();
  const value = store.get(AID_COOKIE)?.value;
  return isValidAid(value) ? value : null;
}

/** Where the address cannot be known: one bucket shared by all such requests. */
export const UNKNOWN_IP = "unknown";

/**
 * The client's address (SPEC §4): the last entry of `x-forwarded-for`, the
 * one written by the proxy in front of the app. Vercel replaces whatever the
 * client sent with the address it saw, so there the header holds that one
 * address. A proxy that appends (nginx `proxy_add_x_forwarded_for`) puts the
 * address it saw after anything the client made up, so the first entry would
 * trust the client. Ports, brackets, zone ids and IPv4-mapped IPv6 are
 * stripped; anything that is not an address falls into `UNKNOWN_IP` rather
 * than a bucket of its own.
 */
export function parseClientIp(forwardedFor: string | null): string {
  const last = forwardedFor
    ?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .at(-1);
  return (last && normalizeIp(last)) || UNKNOWN_IP;
}

function normalizeIp(entry: string): string | null {
  let ip = entry;
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (bracketed?.[1]) ip = bracketed[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
  ip = ip.replace(/%.*$/, "").toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped?.[1]) ip = mapped[1];
  return isIP(ip) === 0 ? null : ip;
}

/**
 * The bucket an address is counted in: an IPv4 address as it is, an IPv6
 * address by its /64 network. One IPv6 subscriber usually holds at least a
 * /64 and may use any address in it, so counting single addresses would let
 * one person start a fresh count at will.
 */
export function ipBucket(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const network = ipv6Groups(ip)
    .slice(0, 4)
    .map((group) => group.toString(16));
  return `${network.join(":")}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address, with `::` expanded. */
function ipv6Groups(ip: string): number[] {
  let text = ip;
  const tail: number[] = [];
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    tail.push(a * 256 + b, c * 256 + d);
    text = text.slice(0, v4.index);
    if (!text.endsWith("::")) text = text.slice(0, -1);
  }
  const [head = "", rest] = text.split("::");
  const parse = (part: string) => (part === "" ? [] : part.split(":").map((group) => parseInt(group, 16)));
  const left = parse(head);
  const right = [...parse(rest ?? ""), ...tail];
  if (rest === undefined) return [...left, ...right];
  return [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right];
}

/** sha256(salt + ip) as hex. Raw IPs are never stored (SPEC §4). */
export function hashIp(ip: string, salt: string): string {
  return createHash("sha256").update(salt + ip).digest("hex");
}

export function getIpHash(request: Request): string {
  const ip = parseClientIp(request.headers.get("x-forwarded-for"));
  return hashIp(ipBucket(ip), getEnv().IP_HASH_SALT);
}
