import type { z } from "zod";

/**
 * The one interface every model call goes through. The real provider and the
 * mock both implement it, so the orchestrator cannot tell them apart.
 */

export type AgentRole = "mike" | "alex";

/** What a call is for: Mike's decision, Alex writing files, Alex repairing. */
export type LlmPurpose = "plan" | "write" | "repair";

export type LlmUsage = { tokensIn: number; tokensOut: number };

export const ZERO_USAGE: LlmUsage = { tokensIn: 0, tokensOut: 0 };

export function addUsage(a: LlmUsage, b: LlmUsage): LlmUsage {
  return { tokensIn: a.tokensIn + b.tokensIn, tokensOut: a.tokensOut + b.tokensOut };
}

export type LlmCall = {
  agent: AgentRole;
  purpose: LlmPurpose;
  system: string;
  prompt: string;
  /**
   * The user's message of this turn, as typed. A real model reads it in
   * `prompt`; only the mock looks here, for its scenario keywords.
   */
  userMessage: string;
  signal: AbortSignal;
};

export type LlmObjectCall<T> = LlmCall & {
  schema: z.ZodType<T>;
  /** Parses JSON a model wrote as text; defaults to `schema`. */
  lenientSchema?: z.ZodType<T>;
};

export type LlmObjectResult<T> = { object: T; model: string; usage: LlmUsage };

export type LlmFinishReason = "stop" | "length" | "other";

export type LlmStreamPart =
  | { type: "text"; text: string }
  /** Always the last part of a stream that ended normally. */
  | { type: "finish"; model: string; usage: LlmUsage; finishReason: LlmFinishReason };

export interface Llm {
  generateObject<T>(call: LlmObjectCall<T>): Promise<LlmObjectResult<T>>;
  /**
   * Text parts followed by one `finish` part. Failures are thrown from the
   * iterator; an aborted `signal` makes it throw the signal's reason.
   */
  streamText(call: LlmCall): AsyncIterable<LlmStreamPart>;
}

/** A model call failed. `message` is safe to show to users. */
export class LlmError extends Error {
  readonly retryable: boolean;
  readonly status?: number;

  constructor(message: string, options: { retryable: boolean; status?: number; cause?: unknown }) {
    super(message, { cause: options.cause });
    this.name = "LlmError";
    this.retryable = options.retryable;
    this.status = options.status;
  }
}

/** The model answered, but not with an object matching the schema. */
export class StructuredOutputError extends LlmError {
  readonly usage: LlmUsage;

  constructor(message: string, options: { usage?: LlmUsage; cause?: unknown } = {}) {
    super(message, { retryable: true, cause: options.cause });
    this.name = "StructuredOutputError";
    this.usage = options.usage ?? ZERO_USAGE;
  }
}
