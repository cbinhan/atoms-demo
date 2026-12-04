import { APICallError, RetryError } from "ai";
import { describe, expect, it } from "vitest";

import { describeForLog, toLlmError } from "@/lib/llm/provider";
import { LlmError } from "@/lib/llm/types";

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
