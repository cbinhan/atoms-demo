import { describe, expect, it } from "vitest";

import { readRunEvents, SseParser, toRunEvent, type SseMessage } from "@/lib/sse/client";
import type { RunEvent } from "@/lib/sse/events";

function parseAll(chunks: string[]): SseMessage[] {
  const parser = new SseParser();
  return chunks.flatMap((chunk) => parser.push(chunk));
}

const SAMPLE =
  'event: run.started\ndata: {"type":"run.started","runId":"r1"}\n\n' +
  ": ping\n\n" +
  'event: agent.delta\ndata: {"type":"agent.delta","messageId":"m1","text":"你好，世界 👋"}\n\n' +
  'event: file.delta\ndata: {"type":"file.delta","path":"js/app.js","chunk":"a\\nb"}\n\n';

describe("SseParser", () => {
  it("parses event and data fields", () => {
    expect(parseAll([SAMPLE])).toEqual([
      { event: "run.started", data: '{"type":"run.started","runId":"r1"}' },
      { event: "agent.delta", data: '{"type":"agent.delta","messageId":"m1","text":"你好，世界 👋"}' },
      { event: "file.delta", data: '{"type":"file.delta","path":"js/app.js","chunk":"a\\nb"}' },
    ]);
  });

  it("gives the same result wherever the input is cut in two", () => {
    const whole = parseAll([SAMPLE]);
    for (let cut = 0; cut <= SAMPLE.length; cut++) {
      expect(parseAll([SAMPLE.slice(0, cut), SAMPLE.slice(cut)]), `cut at ${cut}`).toEqual(whole);
    }
  });

  it("gives the same result when fed one character at a time", () => {
    expect(parseAll(Array.from(SAMPLE))).toEqual(parseAll([SAMPLE]));
  });

  it("accepts CRLF and lone CR line endings, also when split inside a CRLF", () => {
    const crlf = SAMPLE.replace(/\n/g, "\r\n");
    const whole = parseAll([SAMPLE]);
    expect(parseAll([crlf])).toEqual(whole);
    // A final lone "\r" could still become "\r\n", so it is only acted on
    // once something follows it.
    expect(parseAll([SAMPLE.replace(/\n/g, "\r"), ": end\n"])).toEqual(whole);
    for (let cut = 0; cut <= crlf.length; cut++) {
      expect(parseAll([crlf.slice(0, cut), crlf.slice(cut)]), `cut at ${cut}`).toEqual(whole);
    }
  });

  it("ignores comments and heartbeats", () => {
    expect(parseAll([": ping\n\n: another\n\n"])).toEqual([]);
  });

  it("joins several data lines with a newline", () => {
    expect(parseAll(["data: one\ndata: two\n\n"])).toEqual([{ event: "message", data: "one\ntwo" }]);
  });

  it("strips at most one space after the colon and allows a missing one", () => {
    expect(parseAll(["event:x\ndata:  padded\n\n"])).toEqual([{ event: "x", data: " padded" }]);
  });

  it("does not dispatch a message without data, and resets the event name", () => {
    expect(parseAll(["event: lonely\n\ndata: next\n\n"])).toEqual([{ event: "message", data: "next" }]);
  });

  it("holds back a message that is not terminated yet", () => {
    const parser = new SseParser();
    expect(parser.push("event: a\ndata: 1\n")).toEqual([]);
    expect(parser.push("\n")).toEqual([{ event: "a", data: "1" }]);
  });
});

describe("toRunEvent", () => {
  it("returns the payload of a known event", () => {
    expect(toRunEvent({ event: "run.started", data: '{"type":"run.started","runId":"r1"}' })).toEqual({
      type: "run.started",
      runId: "r1",
    });
  });

  it.each([
    ["an unknown event type", { event: "run.exploded", data: '{"type":"run.exploded"}' }],
    ["invalid JSON", { event: "run.started", data: "{nope" }],
    ["a payload that is not an object", { event: "run.started", data: "42" }],
    ["a type that differs from the event name", { event: "run.started", data: '{"type":"run.failed"}' }],
  ])("ignores %s", (_name, message) => {
    expect(toRunEvent(message)).toBeNull();
  });
});

function streamOf(parts: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

async function collect(body: ReadableStream<Uint8Array>): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const event of readRunEvents(body)) events.push(event);
  return events;
}

describe("readRunEvents", () => {
  const bytes = new TextEncoder().encode(SAMPLE);

  it("decodes events and skips heartbeats", async () => {
    expect(await collect(streamOf([bytes]))).toEqual([
      { type: "run.started", runId: "r1" },
      { type: "agent.delta", messageId: "m1", text: "你好，世界 👋" },
      { type: "file.delta", path: "js/app.js", chunk: "a\nb" },
    ]);
  });

  it("survives a multi-byte character cut at every byte position", async () => {
    const whole = await collect(streamOf([bytes]));
    for (let cut = 0; cut <= bytes.length; cut++) {
      const events = await collect(streamOf([bytes.slice(0, cut), bytes.slice(cut)]));
      expect(events, `cut at byte ${cut}`).toEqual(whole);
    }
  });

  it("drops a message cut off by the end of the stream", async () => {
    const partial = new TextEncoder().encode(
      'event: run.started\ndata: {"type":"run.started","runId":"r1"}\n\nevent: run.completed\ndata: {"type":"run.comp',
    );
    expect(await collect(streamOf([partial]))).toEqual([{ type: "run.started", runId: "r1" }]);
  });

  it("releases the body when the consumer stops early", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(bytes);
      },
      cancel() {
        cancelled = true;
      },
    });
    for await (const event of readRunEvents(body)) {
      expect(event.type).toBe("run.started");
      break;
    }
    expect(cancelled).toBe(true);
  });
});
