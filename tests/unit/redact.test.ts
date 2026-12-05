import { describe, expect, it } from "vitest";

import { describeErrorForLog, LOG_EXCERPT_CHARS, redactSecrets } from "@/lib/redact";

/** SPEC §10: the API key never appears in logs. */

describe("redactSecrets", () => {
  it("masks OpenRouter keys, bearer tokens and connection strings", () => {
    const line = redactSecrets(
      "key sk-or-v1-0123456789abcdef0123 header Authorization: Bearer abc.def.ghi db postgresql://user:pw@host/db?sslmode=require",
    );
    expect(line).not.toMatch(/sk-or-v1-0123456789abcdef0123|abc\.def\.ghi|user:pw/);
    expect(line).toContain("sk-[redacted]");
    expect(line).toContain("Bearer [redacted]");
    expect(line).toContain("postgres://[redacted]");
  });

  it("keeps ordinary text and shortens long text", () => {
    expect(redactSecrets("status=503 upstream busy")).toBe("status=503 upstream busy");
    expect(redactSecrets("x".repeat(2000))).toHaveLength(LOG_EXCERPT_CHARS);
  });

  it("describeErrorForLog names the error and masks it", () => {
    expect(describeErrorForLog(new TypeError("fetch failed with sk-abcdefghijklmnop"))).toBe(
      "TypeError: fetch failed with sk-[redacted]",
    );
    expect(describeErrorForLog("plain")).toBe("plain");
  });
});
