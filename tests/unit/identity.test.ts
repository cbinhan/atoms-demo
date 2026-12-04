import { describe, expect, it } from "vitest";

import { isValidAid } from "@/lib/aid";
import { hashIp, parseClientIp } from "@/lib/identity";

describe("parseClientIp", () => {
  it("takes the first x-forwarded-for hop", () => {
    expect(parseClientIp("203.0.113.7, 10.0.0.1, 10.0.0.2")).toBe("203.0.113.7");
    expect(parseClientIp("  2001:db8::1 ")).toBe("2001:db8::1");
  });

  it("falls back to 'unknown'", () => {
    expect(parseClientIp(null)).toBe("unknown");
    expect(parseClientIp("")).toBe("unknown");
    expect(parseClientIp(" , 10.0.0.1")).toBe("unknown");
  });
});

describe("hashIp", () => {
  it("is a deterministic, salted sha256 hex digest without the raw ip", () => {
    const hash = hashIp("203.0.113.7", "salt-a");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashIp("203.0.113.7", "salt-a"));
    expect(hash).not.toBe(hashIp("203.0.113.7", "salt-b"));
    expect(hash).not.toContain("203.0.113.7");
  });
});

describe("isValidAid", () => {
  it("accepts UUID v4 only", () => {
    expect(isValidAid(crypto.randomUUID())).toBe(true);
    expect(isValidAid("00000000-0000-1000-8000-000000000000")).toBe(false);
    expect(isValidAid("not-a-uuid")).toBe(false);
    expect(isValidAid(undefined)).toBe(false);
  });
});
