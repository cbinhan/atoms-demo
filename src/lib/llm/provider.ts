import "server-only";

import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import {
  APICallError,
  generateText,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  RetryError,
  streamText,
  type FinishReason,
  type LanguageModelUsage,
} from "ai";

import { getEnv, type Env } from "@/lib/env";
import { createMockLlm } from "@/lib/llm/mock";
import { modelFor } from "@/lib/llm/models";
import { generateStructured } from "@/lib/llm/structured";
import {
  LlmError,
  StructuredOutputError,
  type Llm,
  type LlmCall,
  type LlmFinishReason,
  type LlmObjectCall,
  type LlmObjectResult,
  type LlmStreamPart,
  type LlmUsage,
} from "@/lib/llm/types";

/**
 * The real models, reached through OpenRouter with the Vercel AI SDK
 * (SPEC §2.1). Server only: the API key never leaves this module, and errors
 * are reduced to a safe message before they travel any further.
 */

/**
 * The SDK retries a call that fails before any output arrived; once the
 * stream has started it does not. One retry is what SPEC §6.3 asks for.
 */
const MAX_RETRIES = 1;

/** Statuses that mean "this request shape is not supported", not "try later". */
const UNSUPPORTED_REQUEST_STATUSES = new Set([400, 404, 422]);

type ProviderEnv = Pick<
  Env,
  "OPENROUTER_API_KEY" | "LLM_BASE_URL" | "MODEL_PLANNER" | "MODEL_ENGINEER"
>;

function toUsage(usage: LanguageModelUsage | undefined): LlmUsage {
  return { tokensIn: usage?.inputTokens ?? 0, tokensOut: usage?.outputTokens ?? 0 };
}

function toFinishReason(reason: FinishReason): LlmFinishReason {
  if (reason === "stop") return "stop";
  if (reason === "length") return "length";
  return "other";
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/** One log line without credentials: keys and bearer tokens are masked. */
export function describeForLog(error: unknown): string {
  const status = APICallError.isInstance(error) ? ` status=${error.statusCode ?? "?"}` : "";
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return (
    status.trim() +
    " " +
    text
      .slice(0, 500)
      .replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-[redacted]")
      .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
  ).trim();
}

function userMessageFor(status: number | undefined): string {
  if (status === 401 || status === 403) return "模型服务鉴权失败，请联系站点维护者。";
  if (status === 402) return "模型服务额度不足，请稍后再试。";
  if (status === 429) return "模型服务繁忙，请稍后再试。";
  if (status !== undefined && status >= 500) return "模型服务暂时不可用，请稍后再试。";
  return "调用模型失败，请重试。";
}

/** Turns anything the SDK throws into an `LlmError`; aborts pass through. */
export function toLlmError(error: unknown): unknown {
  if (error instanceof LlmError || isAbort(error)) return error;

  const cause = RetryError.isInstance(error) ? error.lastError : error;
  if (isAbort(cause)) return cause;

  if (APICallError.isInstance(cause)) {
    const status = cause.statusCode;
    return new LlmError(userMessageFor(status), {
      // 4xx other than timeouts and rate limits will fail the same way again.
      retryable: cause.isRetryable || status === undefined || status >= 500,
      status,
      cause,
    });
  }
  return new LlmError(userMessageFor(undefined), { retryable: true, cause });
}

export function createOpenRouterLlm(env: ProviderEnv): Llm {
  const openrouter = createOpenRouter({
    apiKey: env.OPENROUTER_API_KEY,
    baseURL: env.LLM_BASE_URL,
    compatibility: "strict",
  });

  const fail = (call: LlmCall, error: unknown): unknown => {
    const mapped = toLlmError(error);
    if (mapped instanceof LlmError) {
      console.error(`[llm] ${call.agent}/${call.purpose} failed: ${describeForLog(mapped.cause ?? error)}`);
    }
    return mapped;
  };

  return {
    async generateObject<T>(call: LlmObjectCall<T>): Promise<LlmObjectResult<T>> {
      const config = modelFor(call.agent, env);
      const model = openrouter(config.model);
      const common = {
        model,
        maxOutputTokens: config.maxOutputTokens,
        maxRetries: MAX_RETRIES,
        abortSignal: call.signal,
      };

      const result = await generateStructured<T>({
        schema: call.schema,
        lenientSchema: call.lenientSchema,
        system: call.system,
        prompt: call.prompt,
        signal: call.signal,
        native: async () => {
          try {
            const generated = await generateText({
              ...common,
              instructions: call.system,
              prompt: call.prompt,
              output: Output.object({ schema: call.schema }),
            });
            return { object: generated.output as T, usage: toUsage(generated.usage) };
          } catch (error) {
            if (call.signal.aborted) throw error;
            if (NoObjectGeneratedError.isInstance(error)) {
              throw new StructuredOutputError("structured output did not match the schema", {
                usage: toUsage(error.usage),
                cause: error,
              });
            }
            const unsupported =
              NoOutputGeneratedError.isInstance(error) ||
              (APICallError.isInstance(error) &&
                error.statusCode !== undefined &&
                UNSUPPORTED_REQUEST_STATUSES.has(error.statusCode));
            if (unsupported) {
              throw new StructuredOutputError("structured output is not available", { cause: error });
            }
            throw fail(call, error);
          }
        },
        text: async ({ system, prompt }) => {
          try {
            const generated = await generateText({ ...common, instructions: system, prompt });
            return { text: generated.text, usage: toUsage(generated.usage) };
          } catch (error) {
            if (call.signal.aborted) throw error;
            throw fail(call, error);
          }
        },
      });

      return { object: result.object, model: config.model, usage: result.usage };
    },

    async *streamText(call: LlmCall): AsyncGenerator<LlmStreamPart, void, void> {
      const config = modelFor(call.agent, env);
      const result = streamText({
        model: openrouter(config.model),
        instructions: call.system,
        prompt: call.prompt,
        maxOutputTokens: config.maxOutputTokens,
        maxRetries: MAX_RETRIES,
        abortSignal: call.signal,
        // Errors also arrive as stream parts and are handled below; this only
        // replaces the SDK's default handler, which prints the raw error.
        onError: () => {},
      });

      let usage: LlmUsage | undefined;
      let finishReason: LlmFinishReason = "other";
      try {
        for await (const part of result.stream) {
          if (part.type === "text-delta") {
            if (part.text) yield { type: "text", text: part.text };
          } else if (part.type === "error") {
            throw part.error;
          } else if (part.type === "abort") {
            call.signal.throwIfAborted();
            throw new LlmError("生成被中断，请重试。", { retryable: true });
          } else if (part.type === "finish") {
            usage = toUsage(part.totalUsage);
            finishReason = toFinishReason(part.finishReason);
          }
        }
      } catch (error) {
        // An aborted signal wins over whatever the SDK threw because of it.
        call.signal.throwIfAborted();
        throw fail(call, error);
      }

      call.signal.throwIfAborted();
      if (!usage) throw new LlmError("模型没有返回完整的结果，请重试。", { retryable: true });
      yield { type: "finish", model: config.model, usage, finishReason };
    },
  };
}

let cached: Llm | undefined;

/** The mock when `MOCK_LLM=1`, otherwise the real models. */
export function getLlm(): Llm {
  if (!cached) {
    const env = getEnv();
    cached = env.MOCK_LLM ? createMockLlm() : createOpenRouterLlm(env);
  }
  return cached;
}
