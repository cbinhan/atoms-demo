import { afterEach, describe, expect, it, vi } from "vitest";

import { readRunEvents } from "@/lib/sse/client";
import type { RunEvent } from "@/lib/sse/events";
import { createSseStream, formatSseEvent, SSE_HEADERS, SSE_PING } from "@/lib/sse/server";

const decoder = new TextDecoder();

async function readText(stream: ReadableStream<Uint8Array>): Promise<string> {
  let text = "";
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text;
    text += decoder.decode(value, { stream: true });
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("formatSseEvent", () => {
  it("writes one event and one data line, terminated by a blank line", () => {
    const text = formatSseEvent({ type: "file.delta", path: "a.js", chunk: "x\ny" });
    expect(text).toBe('event: file.delta\ndata: {"type":"file.delta","path":"a.js","chunk":"x\\ny"}\n\n');
  });
});

describe("SSE_HEADERS", () => {
  it("has the headers SPEC §6.2 asks for", () => {
    expect(SSE_HEADERS["Content-Type"]).toMatch(/^text\/event-stream/);
    expect(SSE_HEADERS["Cache-Control"]).toBe("no-cache, no-transform");
    expect(SSE_HEADERS["X-Accel-Buffering"]).toBe("no");
  });
});

describe("createSseStream", () => {
  it("round-trips events through the client reader", async () => {
    const sse = createSseStream();
    const sent: RunEvent[] = [
      { type: "run.started", runId: "r1" },
      { type: "agent.delta", messageId: "m1", text: "多字节 ✓" },
      { type: "run.completed", runId: "r1", versionId: "v1" },
    ];
    for (const event of sent) sse.emit(event);
    sse.close();

    const received: RunEvent[] = [];
    for await (const event of readRunEvents(sse.stream)) received.push(event);
    expect(received).toEqual(sent);
  });

  it("sends a heartbeat comment at the given interval and stops after close", async () => {
    vi.useFakeTimers();
    const sse = createSseStream({ heartbeatMs: 15_000 });
    vi.advanceTimersByTime(31_000);
    sse.close();
    vi.advanceTimersByTime(60_000);
    expect(await readText(sse.stream)).toBe(SSE_PING + SSE_PING);
  });

  it("ignores emit and close after it was closed", async () => {
    const sse = createSseStream();
    sse.emit({ type: "run.started", runId: "r1" });
    sse.close();
    sse.emit({ type: "run.cancelled", runId: "r1" });
    sse.close();
    expect(await readText(sse.stream)).toBe(formatSseEvent({ type: "run.started", runId: "r1" }));
  });

  it("reports a cancelled consumer once and writes nothing afterwards", async () => {
    vi.useFakeTimers();
    const onCancel = vi.fn();
    const sse = createSseStream({ onCancel, heartbeatMs: 1000 });
    await sse.stream.cancel("client went away");
    expect(onCancel).toHaveBeenCalledExactlyOnceWith("client went away");
    expect(() => sse.emit({ type: "run.started", runId: "r1" })).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });
});
