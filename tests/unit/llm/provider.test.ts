import { APICallError, RetryError } from "ai";
import { describe, expect, it, vi } from "vitest";

import { createOpenRouterLlm, describeForLog, toLlmError } from "@/lib/llm/provider";
import { LlmError, type LlmStreamPart } from "@/lib/llm/types";

function apiError(statusCode: number | undefined, isRetryable: boolean, message = "upstream said no") {
  return new APICallError({
    message,
    url: "https://openrouter.ai/api/v1/chat/completions",
    requestBodyValues: { model: "x" },
    statusCode,
    isRetryable,
  });
}

describe("toLlmError", () => {
  it.each([
    [429, true, true, "繁忙"],
    [503, true, true, "暂时不可用"],
    [500, false, true, "暂时不可用"],
    [401, false, false, "鉴权失败"],
    [402, false, false, "额度不足"],
    [400, false, false, "调用模型失败"],
  ])("maps status %i", (status, sdkRetryable, retryable, text) => {
    const mapped = toLlmError(apiError(status, sdkRetryable)) as LlmError;
    expect(mapped).toBeInstanceOf(LlmError);
    expect(mapped.status).toBe(status);
    expect(mapped.retryable).toBe(retryable);
    expect(mapped.message).toContain(text);
  });

  it("never shows the provider's own message to users", () => {
    const mapped = toLlmError(apiError(500, true, "internal: key sk-or-v1-abcdef1234567890 rejected")) as LlmError;
    expect(mapped.message).not.toContain("sk-or");
    expect(mapped.message).not.toContain("internal");
  });

  it("looks inside a RetryError", () => {
    const retry = new RetryError({ message: "gave up", reason: "maxRetriesExceeded", errors: [apiError(429, true)] });
    expect(toLlmError(retry)).toMatchObject({ name: "LlmError", status: 429, retryable: true });
  });

  it("passes aborts and timeouts through untouched", () => {
    const abort = new DOMException("stopped", "AbortError");
    const timeout = new DOMException("too slow", "TimeoutError");
    expect(toLlmError(abort)).toBe(abort);
    expect(toLlmError(timeout)).toBe(timeout);
    const wrapped = new RetryError({ message: "x", reason: "abort", errors: [abort] });
    expect(toLlmError(wrapped)).toBe(abort);
  });

  it("treats anything else as a retryable failure", () => {
    expect(toLlmError(new TypeError("fetch failed"))).toMatchObject({ name: "LlmError", retryable: true });
    const existing = new LlmError("x", { retryable: false });
    expect(toLlmError(existing)).toBe(existing);
  });
});

describe("describeForLog", () => {
  it("includes the status and masks credentials", () => {
    const line = describeForLog(
      apiError(401, false, "bad key sk-or-v1-0123456789abcdef and Authorization: Bearer sk-or-v1-zzzzzzzzzzzz"),
    );
    expect(line).toContain("status=401");
    expect(line).not.toMatch(/sk-or-v1-0123456789abcdef|sk-or-v1-zzzzzzzzzzzz/);
    expect(line).toContain("[redacted]");
  });
});

/**
 * SPEC §6.3: a transient error before the first token is retried once, by
 * the SDK. These run the real provider over a scripted network.
 */
describe("retry of transient errors", () => {
  const ENV = {
    OPENROUTER_API_KEY: "sk-or-v1-test-key-0000000000",
    LLM_BASE_URL: "https://openrouter.example/api/v1",
    MODEL_PLANNER: "planner-model",
    MODEL_ENGINEER: "engineer-model",
  };

  const chunk = (body: object) => `data: ${JSON.stringify(body)}\n\n`;
  const base = { id: "gen-1", object: "chat.completion.chunk", created: 0, model: "engineer-model" };
  const streamOk = () =>
    new Response(
      chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "你好" }, finish_reason: null }] }) +
        chunk({
          ...base,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
        }) +
        "data: [DONE]\n\n",
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
  // `retry-after-ms` keeps the SDK from waiting its default two seconds.
  const failure = (status: number) =>
    new Response(JSON.stringify({ error: { message: "upstream trouble", code: status } }), {
      status,
      headers: { "Content-Type": "application/json", "retry-after-ms": "1" },
    });

  async function collect(fetch: typeof globalThis.fetch): Promise<LlmStreamPart[]> {
    const llm = createOpenRouterLlm(ENV, { fetch });
    const parts: LlmStreamPart[] = [];
    for await (const part of llm.streamText({
      agent: "alex",
      purpose: "write",
      system: "s",
      prompt: "p",
      userMessage: "u",
      signal: new AbortController().signal,
    })) {
      parts.push(part);
    }
    return parts;
  }

  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

  it("retries a 503 once and then streams normally", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(failure(503)).mockResolvedValueOnce(streamOk());
    const parts = await collect(fetch);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(parts[0]).toEqual({ type: "text", text: "你好" });
    expect(parts.at(-1)).toMatchObject({ type: "finish", usage: { tokensIn: 12, tokensOut: 3 } });
  });

  it("gives up after the one retry, with a retryable error for the user", async () => {
    const logged = quiet();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => failure(503));
    await expect(collect(fetch)).rejects.toMatchObject({ name: "LlmError", retryable: true, status: 503 });
    expect(fetch).toHaveBeenCalledTimes(2);
    // The log names the status and never the key.
    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).toContain("503");
    expect(line).not.toContain(ENV.OPENROUTER_API_KEY);
    logged.mockRestore();
  });

  it("does not retry an error that would fail the same way again", async () => {
    const logged = quiet();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => failure(400));
    await expect(collect(fetch)).rejects.toMatchObject({ name: "LlmError", retryable: false });
    expect(fetch).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
