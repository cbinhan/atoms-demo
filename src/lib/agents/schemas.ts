import { z } from "zod";

import { issueSchema } from "@/lib/runtime/bridge-messages";

/**
 * Structured types of the agent layer (SPEC §5.2) and the run request
 * (SPEC §6.1). Shared by server and client code, so this module must stay
 * free of server-only imports.
 */

export const MIKE_INTENTS = ["create", "edit", "question"] as const;
export type MikeIntent = (typeof MIKE_INTENTS)[number];

export const MAX_TITLE_CHARS = 12;
export const MAX_REQUIREMENTS_PER_TURN = 8;
export const MAX_PLAN_REQUIREMENTS = 40;
export const MAX_USER_MESSAGE_CHARS = 4000;
export const MAX_FIX_ISSUES = 10;

export const plannedFileSchema = z.object({
  path: z.string(),
  purpose: z.string(),
});
export type PlannedFile = z.infer<typeof plannedFileSchema>;

/**
 * What Mike is asked to produce. Every key is required and the optional ones
 * are nullable, which is the shape strict structured-output modes accept.
 * `normalizeDecision` (agents/mike.ts) turns it into a `MikeDecision`.
 */
export const mikeOutputSchema = z.object({
  intent: z.enum(MIKE_INTENTS),
  reply: z.string(),
  brief: z.string(),
  title: z.string().nullable(),
  icon: z.string().nullable(),
  requirements: z.array(z.string()),
  files: z.array(plannedFileSchema).nullable(),
  targetFiles: z.array(z.string()).nullable(),
});
export type MikeOutput = z.infer<typeof mikeOutputSchema>;

const NULLABLE_OUTPUT_KEYS = ["title", "icon", "files", "targetFiles"] as const;

/**
 * Same shape, for JSON that a model wrote as plain text: keys it left out are
 * read as null instead of failing the whole decision.
 */
export const mikeOutputLenientSchema = z.preprocess((value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const filled: Record<string, unknown> = { ...value };
  for (const key of NULLABLE_OUTPUT_KEYS) filled[key] ??= null;
  filled.requirements ??= [];
  filled.brief ??= "";
  return filled;
}, mikeOutputSchema);

/** Mike's decision for one turn (SPEC §5.2). */
export type MikeDecision = {
  intent: MikeIntent;
  /** Shown to the user: the answer for a question, otherwise a short note. */
  reply: string;
  /** The task for Alex; empty for a question. */
  brief: string;
  title?: string;
  icon?: string;
  requirements: string[];
  files?: PlannedFile[];
  targetFiles?: string[];
};

export const projectPlanSchema = z.object({
  requirements: z.array(z.object({ id: z.string(), text: z.string() })),
  files: z.array(plannedFileSchema),
});
/** Stored in `projects.plan` (SPEC §5.2). */
export type ProjectPlan = z.infer<typeof projectPlanSchema>;

const messageText = z.string().trim().min(1).max(MAX_USER_MESSAGE_CHARS);

/** Body of `POST /api/projects/:id/runs` (SPEC §6.1). */
export const runRequestSchema = z.discriminatedUnion("trigger", [
  z.object({ trigger: z.literal("message"), message: messageText }),
  z.object({
    trigger: z.literal("fix"),
    message: messageText.optional(),
    issues: z.array(issueSchema).min(1).max(MAX_FIX_ISSUES),
  }),
]);
export type RunRequest = z.infer<typeof runRequestSchema>;

/** Body of `POST /api/projects`. */
export const createProjectSchema = z.object({ prompt: messageText });
