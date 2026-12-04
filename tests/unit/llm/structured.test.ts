import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { mikeOutputLenientSchema, mikeOutputSchema } from "@/lib/agents/schemas";
import { extractJson, generateStructured } from "@/lib/llm/structured";
import { LlmError, StructuredOutputError } from "@/lib/llm/types";

const schema = z.object({ name: z.string(), count: z.number() });
type Value = z.infer<typeof schema>;

const usage = (tokensIn: number, tokensOut: number) => ({ tokensIn, tokensOut });
type TextCall = Parameters<typeof generateStructured<Value>>[0]["text"];
const live = () => new AbortController().signal;

function request(overrides: Partial<Parameters<typeof generateStructured<Value>>[0]> = {}) {
  return {
    schema,
    system: "SYSTEM",
    prompt: "PROMPT",
    signal: live(),
    native: vi.fn(async () => ({ object: { name: "a", count: 1 }, usage: usage(10, 2) })),
    text: vi.fn(async () => ({ text: '{"name":"b","count":2}', usage: usage(20, 4) })),
    ...overrides,
  };
}

describe("extractJson", () => {
  it.each([
    ["plain JSON", '{"a":1}'],
    ["surrounding whitespace", '  \n{"a":1}\n '],
    ["a json fence", '```json\n{"a":1}\n```'],
    ["a bare fence", '```\n{"a":1}\n```'],
    ["prose around the object", '好的，这是结果：\n{"a":1}\n希望有帮助。'],
  ])("reads %s", (_name, text) => {
    expect(extractJson(text)).toEqual({ a: 1 });
  });

  it("throws on text without JSON", () => {
    expect(() => extractJson("抱歉，我做不到。")).toThrow();
  });
});

describe("generateStructured", () => {
  it("uses the native result and makes no text call", async () => {
    const req = request();
    await expect(generateStructured(req)).resolves.toEqual({
      object: { name: "a", count: 1 },
      usage: usage(10, 2),
      mode: "native",
    });
    expect(req.text).not.toHaveBeenCalled();
  });

  it("falls back to JSON text, asking for the schema, and adds up the usage", async () => {
    const text = vi
      .fn<TextCall>()
      .mockResolvedValue({ text: '```json\n{"name":"b","count":2}\n```', usage: usage(20, 4) });
    const req = request({
      native: vi.fn(async () => {
        throw new StructuredOutputError("unsupported", { usage: usage(5, 1) });
      }),
      text,
    });
    await expect(generateStructured(req)).resolves.toEqual({
      object: { name: "b", count: 2 },
      usage: usage(25, 5),
      mode: "json",
    });
    expect(text).toHaveBeenCalledTimes(1);
    const sent = text.mock.calls[0][0];
    expect(sent.system).toContain("SYSTEM");
    expect(sent.system).toContain("只输出一个 JSON 对象");
    expect(sent.system).toContain('"count"');
    expect(sent.prompt).toBe("PROMPT");
  });

  it("retries once, telling the model what was wrong with its output", async () => {
    const text = vi
      .fn()
      .mockResolvedValueOnce({ text: '{"name":"b","count":"two"}', usage: usage(20, 4) })
      .mockResolvedValueOnce({ text: '{"name":"b","count":2}', usage: usage(30, 4) });
    const req = request({
      native: vi.fn(async () => {
        throw new StructuredOutputError("unsupported");
      }),
      text,
    });
    const result = await generateStructured(req);
    expect(result.object).toEqual({ name: "b", count: 2 });
    expect(result.usage).toEqual(usage(50, 8));

    const retry = text.mock.calls[1][0];
    expect(retry.prompt).toContain("PROMPT");
    expect(retry.prompt).toContain('{"name":"b","count":"two"}');
    expect(retry.prompt).toContain("count");
    expect(retry.prompt).toContain("请重新输出");
  });

  it("also retries when the reply is not JSON at all", async () => {
    const text = vi
      .fn()
      .mockResolvedValueOnce({ text: "我想先问一个问题", usage: usage(1, 1) })
      .mockResolvedValueOnce({ text: '{"name":"b","count":2}', usage: usage(1, 1) });
    const req = request({
      native: vi.fn(async () => {
        throw new StructuredOutputError("unsupported");
      }),
      text,
    });
    await expect(generateStructured(req)).resolves.toMatchObject({ mode: "json" });
    expect(text.mock.calls[1][0].prompt).toContain("不是合法的 JSON");
  });

  it("gives up after the second bad reply, keeping the usage", async () => {
    const req = request({
      native: vi.fn(async () => {
        throw new StructuredOutputError("unsupported", { usage: usage(1, 1) });
      }),
      text: vi.fn(async () => ({ text: "{}", usage: usage(10, 1) })),
    });
    const error = await generateStructured(req).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StructuredOutputError);
    expect((error as StructuredOutputError).usage).toEqual(usage(21, 3));
    expect((error as StructuredOutputError).retryable).toBe(true);
    expect(req.text).toHaveBeenCalledTimes(2);
  });

  it("does not fall back when the call itself failed", async () => {
    const failure = new LlmError("模型服务繁忙", { retryable: true, status: 429 });
    const req = request({
      native: vi.fn(async () => {
        throw failure;
      }),
    });
    await expect(generateStructured(req)).rejects.toBe(failure);
    expect(req.text).not.toHaveBeenCalled();
  });

  it("does not fall back once the signal is aborted", async () => {
    const controller = new AbortController();
    const req = request({
      signal: controller.signal,
      native: vi.fn(async () => {
        controller.abort();
        throw new StructuredOutputError("unsupported");
      }),
    });
    await expect(generateStructured(req)).rejects.toBeInstanceOf(StructuredOutputError);
    expect(req.text).not.toHaveBeenCalled();
  });

  it("stops between the two text attempts when aborted", async () => {
    const controller = new AbortController();
    const text = vi.fn(async () => {
      controller.abort();
      return { text: "not json", usage: usage(1, 1) };
    });
    const req = request({
      signal: controller.signal,
      native: vi.fn(async () => {
        throw new StructuredOutputError("unsupported");
      }),
      text,
    });
    await expect(generateStructured(req)).rejects.toMatchObject({ name: "AbortError" });
    expect(text).toHaveBeenCalledTimes(1);
  });

  it("parses the text fallback with the lenient schema", async () => {
    const result = await generateStructured({
      schema: mikeOutputSchema,
      lenientSchema: mikeOutputLenientSchema,
      system: "S",
      prompt: "P",
      signal: live(),
      native: async () => {
        throw new StructuredOutputError("unsupported");
      },
      // A question answered without the keys that do not apply to it.
      text: async () => ({ text: '{"intent":"question","reply":"存在本地。"}', usage: usage(1, 1) }),
    });
    expect(result.object).toEqual({
      intent: "question",
      reply: "存在本地。",
      brief: "",
      title: null,
      icon: null,
      requirements: [],
      files: null,
      targetFiles: null,
    });
  });
});
