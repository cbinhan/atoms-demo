import "server-only";

import { z } from "zod";

/**
 * Server-side environment variables (SPEC §2.3). Keep `.env.example` in sync.
 */
const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1),
    OPENROUTER_API_KEY: z.string().min(1).optional(),
    LLM_BASE_URL: z.url().default("https://openrouter.ai/api/v1"),
    MODEL_ENGINEER: z.string().min(1).default("anthropic/claude-sonnet-5.5"),
    MODEL_PLANNER: z.string().min(1).default("anthropic/claude-haiku-5.5"),
    MOCK_LLM: z
      .enum(["0", "1"])
      .transform((value) => value === "1")
      .default(false),
    APP_URL: z.url().default("http://localhost:3000"),
    IP_HASH_SALT: z.string().min(1),
    RATE_LIMIT_RUNS_PER_DAY: z.coerce.number().int().positive().default(20),
    RATE_LIMIT_RUNS_PER_IP_PER_DAY: z.coerce
      .number()
      .int()
      .positive()
      .default(100),
    GLOBAL_DAILY_TOKEN_BUDGET: z.coerce
      .number()
      .int()
      .positive()
      .default(3_000_000),
  })
  .superRefine((env, ctx) => {
    if (!env.MOCK_LLM && !env.OPENROUTER_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["OPENROUTER_API_KEY"],
        message: "required when MOCK_LLM is not 1",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Parses an env source. Empty strings count as unset so that `KEY=` lines in
 * .env files fall back to defaults. Error messages list variable names only,
 * never values.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ""),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment variables: ${details}`);
  }
  return result.data;
}

let cached: Env | undefined;

/**
 * Lazily parsed and cached, so importing this module never throws during
 * `next build` (which evaluates route modules) when runtime vars are absent.
 */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
