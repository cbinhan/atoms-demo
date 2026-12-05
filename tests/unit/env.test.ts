import { describe, expect, it } from "vitest";

import { parseEnv } from "@/lib/env";

const base = {
  DATABASE_URL: "postgresql://user:pass@example.neon.tech/db",
  IP_HASH_SALT: "salt",
};

describe("parseEnv", () => {
  it("applies SPEC §2.3 defaults in mock mode", () => {
    const env = parseEnv({ ...base, MOCK_LLM: "1" });
    expect(env).toMatchObject({
      MOCK_LLM: true,
      LLM_BASE_URL: "https://openrouter.ai/api/v1",
      MODEL_ENGINEER: "anthropic/claude-sonnet-5.5",
      MODEL_PLANNER: "anthropic/claude-haiku-5.5",
      APP_URL: "http://localhost:3000",
      RATE_LIMIT_RUNS_PER_DAY: 20,
      RATE_LIMIT_RUNS_PER_IP_PER_DAY: 100,
      GLOBAL_DAILY_TOKEN_BUDGET: 3_000_000,
    });
    expect(env.OPENROUTER_API_KEY).toBeUndefined();
  });

  it("requires OPENROUTER_API_KEY when MOCK_LLM is not 1", () => {
    expect(() => parseEnv(base)).toThrow(/OPENROUTER_API_KEY/);
    expect(() => parseEnv({ ...base, MOCK_LLM: "0" })).toThrow(/OPENROUTER_API_KEY/);
    expect(parseEnv({ ...base, OPENROUTER_API_KEY: "sk-test" }).MOCK_LLM).toBe(false);
  });

  it("treats empty strings as unset", () => {
    expect(() => parseEnv({ ...base, MOCK_LLM: "1", IP_HASH_SALT: "" })).toThrow(/IP_HASH_SALT/);
    expect(parseEnv({ ...base, MOCK_LLM: "1", RATE_LIMIT_RUNS_PER_DAY: "" }).RATE_LIMIT_RUNS_PER_DAY).toBe(20);
  });

  it("coerces numeric limits", () => {
    const env = parseEnv({ ...base, MOCK_LLM: "1", RATE_LIMIT_RUNS_PER_DAY: "5" });
    expect(env.RATE_LIMIT_RUNS_PER_DAY).toBe(5);
  });

  it("never echoes secret values in errors", () => {
    expect(() => parseEnv({ DATABASE_URL: "postgresql://secret-password@host/db" })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("secret-password") }),
    );
  });
});
