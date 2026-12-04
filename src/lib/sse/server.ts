import "server-only";

import type { RunEvent } from "@/lib/sse/events";

/**
 * Server side of the run stream (SPEC §6.2): `event: <type>\ndata: <json>\n\n`
 * frames, plus a comment line every 15 seconds so that proxies keep the
 * connection open.
 */

export const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  // `no-transform` also keeps compression middleware from buffering the stream.
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
} as const;

export const SSE_HEARTBEAT_MS = 15_000;
export const SSE_PING = ": ping\n\n";

/** JSON never contains a raw newline, so the payload always fits one `data:` line. */
export function formatSseEvent(event: RunEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export type SseStream = {
  /** The response body. */
  stream: ReadableStream<Uint8Array>;
  /** Writes one event; does nothing once the stream is closed or cancelled. */
  emit: (event: RunEvent) => void;
  /** Ends the response. Safe to call more than once. */
  close: () => void;
};

export type SseStreamOptions = {
  /** The consumer went away (the client disconnected). */
  onCancel?: (reason: unknown) => void;
  heartbeatMs?: number;
};

export function createSseStream(options: SseStreamOptions = {}): SseStream {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let open = true;

  const stop = () => {
    open = false;
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };

  const write = (text: string) => {
    if (!open || !controller) return;
    try {
      controller.enqueue(encoder.encode(text));
    } catch {
      // The stream was torn down between the check and the write.
      stop();
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
      timer = setInterval(() => write(SSE_PING), options.heartbeatMs ?? SSE_HEARTBEAT_MS);
    },
    cancel(reason) {
      stop();
      options.onCancel?.(reason);
    },
  });

  return {
    stream,
    emit: (event) => write(formatSseEvent(event)),
    close: () => {
      if (!open) return;
      stop();
      try {
        controller?.close();
      } catch {
        // Already closed or errored.
      }
    },
  };
}
