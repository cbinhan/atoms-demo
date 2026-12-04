import { RUN_EVENT_TYPES, type RunEvent, type RunEventType } from "@/lib/sse/events";

/**
 * Browser side of the run stream (SPEC §6.2). The run is started with a POST,
 * which `EventSource` cannot do, so the response body is parsed here.
 */

export type SseMessage = { event: string; data: string };

/**
 * Incremental parser for the `text/event-stream` format. The messages it
 * returns do not depend on how the input was split across `push` calls.
 */
export class SseParser {
  private buffer = "";
  private event = "";
  private data: string[] = [];

  push(chunk: string): SseMessage[] {
    this.buffer += chunk;
    const messages: SseMessage[] = [];

    for (;;) {
      const end = this.buffer.search(/[\r\n]/);
      if (end === -1) break;
      let next = end + 1;
      if (this.buffer[end] === "\r") {
        // A "\r" at the very end may be the first half of "\r\n".
        if (next === this.buffer.length) break;
        if (this.buffer[next] === "\n") next++;
      }
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(next);
      this.consumeLine(line, messages);
    }
    return messages;
  }

  private consumeLine(line: string, messages: SseMessage[]): void {
    if (line === "") {
      // A blank line dispatches the message collected so far.
      if (this.data.length > 0) {
        messages.push({ event: this.event || "message", data: this.data.join("\n") });
      }
      this.event = "";
      this.data = [];
      return;
    }
    if (line.startsWith(":")) return; // comment, e.g. the heartbeat

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") this.event = value;
    else if (field === "data") this.data.push(value);
    // `id` and `retry` are not used by this protocol.
  }
}

const KNOWN_TYPES: ReadonlySet<string> = new Set<RunEventType>(RUN_EVENT_TYPES);

/** Returns the run event a message carries, or null if it is not one we know. */
export function toRunEvent(message: SseMessage): RunEvent | null {
  if (!KNOWN_TYPES.has(message.event)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(message.data);
  } catch {
    return null;
  }
  if (typeof payload !== "object" || payload === null) return null;
  if ((payload as { type?: unknown }).type !== message.event) return null;
  return payload as RunEvent;
}

/**
 * Reads run events from a response body until it ends. A message that was cut
 * off by the end of the stream is dropped, as the format requires.
 */
export async function* readRunEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<RunEvent, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      for (const message of parser.push(text)) {
        const event = toRunEvent(message);
        if (event) yield event;
      }
      if (done) return;
    }
  } finally {
    // Runs on normal end, on error, and when the consumer stops iterating.
    reader.cancel().catch(() => {});
  }
}
