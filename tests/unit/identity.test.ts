import { describe, expect, it, vi } from "vitest";

import { isValidAid } from "@/lib/aid";
import { getIpHash, hashIp, ipBucket, parseClientIp, UNKNOWN_IP } from "@/lib/identity";

vi.mock("@/lib/env", () => ({ getEnv: () => ({ IP_HASH_SALT: "test-salt" }) }));

describe("parseClientIp", () => {
  it("takes the last x-forwarded-for entry, the one the proxy in front wrote", () => {
    // Vercel: the header holds only the address it saw.
    expect(parseClientIp("203.0.113.7")).toBe("203.0.113.7");
    // An appending proxy: whatever the client made up comes first.
    expect(parseClientIp("1.1.1.1, 9.9.9.9, 203.0.113.7")).toBe("203.0.113.7");
    expect(parseClientIp("  2001:db8::1 ")).toBe("2001:db8::1");
    expect(parseClientIp(" , 203.0.113.7")).toBe("203.0.113.7");
  });

  it("strips ports, brackets, zone ids and the IPv4-mapped prefix", () => {
    expect(parseClientIp("203.0.113.7:51234")).toBe("203.0.113.7");
    expect(parseClientIp("[2001:DB8::1]:443")).toBe("2001:db8::1");
    expect(parseClientIp("[2001:db8::1]")).toBe("2001:db8::1");
    expect(parseClientIp("fe80::1%en0")).toBe("fe80::1");
    expect(parseClientIp("::ffff:192.0.2.1")).toBe("192.0.2.1");
  });

  it("puts anything that is not an address in the shared 'unknown' bucket", () => {
    expect(parseClientIp(null)).toBe(UNKNOWN_IP);
    expect(parseClientIp("")).toBe(UNKNOWN_IP);
    expect(parseClientIp(" , ")).toBe(UNKNOWN_IP);
    expect(parseClientIp("not-an-ip")).toBe(UNKNOWN_IP);
    expect(parseClientIp("999.1.1.1")).toBe(UNKNOWN_IP);
    expect(parseClientIp("203.0.113.7, garbage")).toBe(UNKNOWN_IP);
  });
});

describe("ipBucket", () => {
  it("keeps an IPv4 address and the unknown bucket as they are", () => {
    expect(ipBucket("203.0.113.7")).toBe("203.0.113.7");
    expect(ipBucket(UNKNOWN_IP)).toBe(UNKNOWN_IP);
  });

  it("counts an IPv6 address by its /64 network", () => {
    expect(ipBucket("2001:db8:aa:bb::1")).toBe("2001:db8:aa:bb::/64");
    expect(ipBucket("2001:db8:aa:bb:ffff:1:2:3")).toBe("2001:db8:aa:bb::/64");
    expect(ipBucket("2001:db8:aa:bc::1")).toBe("2001:db8:aa:bc::/64");
  });

  it("expands :: wherever it is, and an IPv4 tail", () => {
    expect(ipBucket("2001:db8::1:0:0:1")).toBe("2001:db8:0:0::/64");
    expect(ipBucket("2001:db8:0:0:1::1")).toBe("2001:db8:0:0::/64");
    expect(ipBucket("2001:0db8:0000:0001::")).toBe("2001:db8:0:1::/64");
    expect(ipBucket("::1")).toBe("0:0:0:0::/64");
    expect(ipBucket("::")).toBe("0:0:0:0::/64");
    expect(ipBucket("64:ff9b::192.0.2.33")).toBe("64:ff9b:0:0::/64");
    expect(ipBucket("1:2:3:4:5:6:192.0.2.33")).toBe("1:2:3:4::/64");
  });
});

describe("getIpHash", () => {
  const request = (forwardedFor?: string) =>
    new Request("http://localhost/api", { headers: forwardedFor ? { "x-forwarded-for": forwardedFor } : {} });

  it("cannot be changed by entries the client puts in front", () => {
    expect(getIpHash(request("1.1.1.1, 203.0.113.7"))).toBe(getIpHash(request("203.0.113.7")));
    expect(getIpHash(request("8.8.8.8, 203.0.113.7"))).toBe(getIpHash(request("203.0.113.7")));
  });

  it("is the same for every address of one IPv6 /64, and differs across them", () => {
    const home = getIpHash(request("2001:db8:aa:bb::1"));
    expect(getIpHash(request("2001:db8:aa:bb::abcd"))).toBe(home);
    expect(getIpHash(request("2001:db8:aa:bc::1"))).not.toBe(home);
  });

  it("hashes with the salt and never contains the address", () => {
    const hash = getIpHash(request("203.0.113.7"));
    expect(hash).toBe(hashIp("203.0.113.7", "test-salt"));
    expect(hash).not.toContain("203.0.113.7");
    expect(getIpHash(request())).toBe(hashIp(UNKNOWN_IP, "test-salt"));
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
