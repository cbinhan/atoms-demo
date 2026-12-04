import { describe, expect, it } from "vitest";

import { mikeOutputSchema } from "@/lib/agents/schemas";
import { createMockLlm, MOCK_KEYWORDS, mockAlexOutput } from "@/lib/llm/mock";
import {
  MOCK_APP_FILES,
  MOCK_APP_INTRO,
  MOCK_APP_JS_RUNTIME_ERROR,
  MOCK_APP_JS_SYNTAX_ERROR,
  MOCK_APP_SUMMARY,
} from "@/lib/llm/mock-app";
import type { LlmCall, LlmStreamPart } from "@/lib/llm/types";
import { applyChanges, type FileChange } from "@/lib/protocol/apply-changes";
import { FileStreamParser, type ParserEvent } from "@/lib/protocol/file-stream-parser";
import { assemble } from "@/lib/runtime/assemble";
import { staticCheck } from "@/lib/runtime/static-check";

function call(overrides: Partial<LlmCall> = {}): LlmCall {
  return {
    agent: "alex",
    purpose: "write",
    system: "system",
    prompt: "prompt",
    userMessage: "做一个记账本",
    signal: new AbortController().signal,
    ...overrides,
  };
}

function parse(output: string): ParserEvent[] {
  const parser = new FileStreamParser();
  return [...parser.push(output), ...parser.end()];
}

function filesOf(events: ParserEvent[]): Record<string, string> {
  const changes: FileChange[] = [];
  for (const event of events) {
    if (event.type === "file_end") changes.push({ type: "write", path: event.path, content: event.content });
  }
  return applyChanges({}, changes);
}

describe("mock app", () => {
  it("passes the static check without errors or warnings", () => {
    expect(staticCheck(MOCK_APP_FILES)).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it("assembles without warnings", () => {
    const result = assemble(MOCK_APP_FILES, { projectId: "p", versionId: "v", initialStore: {} });
    expect(result.warnings).toEqual([]);
  });

  it("the syntax-error variant has exactly one syntax error in js/app.js", () => {
    const check = staticCheck({ ...MOCK_APP_FILES, "js/app.js": MOCK_APP_JS_SYNTAX_ERROR });
    expect(check.errors).toHaveLength(1);
    expect(check.errors[0]).toMatchObject({ kind: "syntax", file: "js/app.js" });
  });

  it("the runtime-error variant is statically fine", () => {
    const check = staticCheck({ ...MOCK_APP_FILES, "js/app.js": MOCK_APP_JS_RUNTIME_ERROR });
    expect(check.ok).toBe(true);
    expect(MOCK_APP_JS_RUNTIME_ERROR).toContain("App.analytics.track");
  });
});

describe("mockAlexOutput", () => {
  it("writes the whole app in the file protocol", () => {
    const events = parse(mockAlexOutput(call()));
    expect(events[0]).toEqual({ type: "text", text: MOCK_APP_INTRO });
    expect(events.at(-1)).toEqual({ type: "summary", text: MOCK_APP_SUMMARY });
    expect(events.some((event) => event.type === "file_end" && event.truncated)).toBe(false);
    expect(filesOf(events)).toEqual(MOCK_APP_FILES);
  });

  it("breaks js/app.js for the syntax-error keyword", () => {
    const files = filesOf(parse(mockAlexOutput(call({ userMessage: `记账本 ${MOCK_KEYWORDS.syntaxError}` }))));
    expect(files["js/app.js"]).toBe(MOCK_APP_JS_SYNTAX_ERROR);
    expect(files["index.html"]).toBe(MOCK_APP_FILES["index.html"]);
  });

  it("makes the app throw for the runtime-error keyword", () => {
    const files = filesOf(parse(mockAlexOutput(call({ userMessage: MOCK_KEYWORDS.runtimeError }))));
    expect(files["js/app.js"]).toBe(MOCK_APP_JS_RUNTIME_ERROR);
  });

  it("a repair rewrites only js/app.js, correctly, whatever the keyword", () => {
    const events = parse(mockAlexOutput(call({ purpose: "repair", userMessage: MOCK_KEYWORDS.syntaxError })));
    expect(filesOf(events)).toEqual({ "js/app.js": MOCK_APP_FILES["js/app.js"] });
    expect(events.at(-1)?.type).toBe("summary");
  });
});

describe("createMockLlm", () => {
  const llm = createMockLlm({ chunkDelayMs: null, planDelayMs: 0 });
  const mikeCall = (userMessage: string) => ({
    ...call({ agent: "mike", purpose: "plan", userMessage }),
    schema: mikeOutputSchema,
  });

  it("Mike returns the fixed create decision", async () => {
    const result = await llm.generateObject(mikeCall("做一个记账本"));
    expect(result.object.intent).toBe("create");
    expect(result.object.title).toBe("记账本");
    expect(result.object.files?.map((file) => file.path)).toEqual(Object.keys(MOCK_APP_FILES));
    expect(result.model).toBe("mock/mike");
    expect(result.usage.tokensIn).toBeGreaterThan(0);
    expect(result.usage.tokensOut).toBeGreaterThan(0);
  });

  it("Mike answers instead for the question keyword", async () => {
    const result = await llm.generateObject(mikeCall(`${MOCK_KEYWORDS.question} 数据存在哪里？`));
    expect(result.object.intent).toBe("question");
    expect(result.object.brief).toBe("");
    expect(result.object.reply.length).toBeGreaterThan(10);
  });

  it("Alex streams the output in small chunks and ends with a finish part", async () => {
    const parts: LlmStreamPart[] = [];
    for await (const part of llm.streamText(call())) parts.push(part);

    const finish = parts.at(-1);
    expect(finish).toMatchObject({ type: "finish", model: "mock/alex", finishReason: "stop" });
    const texts = parts.filter((part) => part.type === "text").map((part) => part.text);
    expect(texts.length).toBeGreaterThan(50);
    expect(texts.join("")).toBe(mockAlexOutput(call()));
  });

  it("stops with the signal's reason as soon as it is aborted, even while pausing", async () => {
    const controller = new AbortController();
    const slow = createMockLlm({ chunkDelayMs: [60_000, 60_000], planDelayMs: 60_000 });

    const stream = slow.streamText(call({ signal: controller.signal }))[Symbol.asyncIterator]();
    const pending = stream.next();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });

    const second = new AbortController();
    const planning = slow.generateObject({ ...mikeCall("x"), signal: second.signal });
    second.abort();
    await expect(planning).rejects.toMatchObject({ name: "AbortError" });
  });
});
