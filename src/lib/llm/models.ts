import type { Env } from "@/lib/env";
import type { AgentRole } from "@/lib/llm/types";

/** Output caps per call (SPEC §10). */
export const MAX_OUTPUT_TOKENS: Record<AgentRole, number> = {
  mike: 2000,
  alex: 20_000,
};

export type ModelConfig = { model: string; maxOutputTokens: number };

type ModelEnv = Pick<Env, "MODEL_PLANNER" | "MODEL_ENGINEER">;

/** Which model an agent uses (SPEC §5.1). */
export function modelFor(agent: AgentRole, env: ModelEnv): ModelConfig {
  return {
    model: agent === "mike" ? env.MODEL_PLANNER : env.MODEL_ENGINEER,
    maxOutputTokens: MAX_OUTPUT_TOKENS[agent],
  };
}
