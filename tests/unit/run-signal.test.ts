import { afterEach, describe, expect, it, vi } from "vitest";

import { createRunSignal } from "@/lib/run-signal";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs the garbage collector until weak references have really been cleared. */
async function collectGarbage(): Promise<void> {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error("tests must run with --expose-gc (see vitest.config.mts)");
  for (let i = 0; i < 5; i++) {
    gc();
    await sleep(5);
  }
}

const requestWith = (signal?: AbortSignal) =>
  new Request("http://localhost/api/projects/x/runs", { method: "POST", body: "{}", signal });

afterEach(() => {
  vi.useRealTimers();
});

describe("createRunSignal", () => {
  it("aborts as a stop when the request is aborted", () => {
    const client = new AbortController();
    const run = createRunSignal(requestWith(client.signal), 60_000);
    expect(run.signal.aborted).toBe(false);

    client.abort();
    expect(run.signal.aborted).toBe(true);
    expect(run.signal.reason).toMatchObject({ name: "AbortError" });
    run.dispose();
  });

  it("is aborted from the start for a request that was already aborted", () => {
    const client = new AbortController();
    client.abort();
    const run = createRunSignal(requestWith(client.signal), 60_000);
    expect(run.signal.aborted).toBe(true);
    expect(run.signal.reason).toMatchObject({ name: "AbortError" });
    run.dispose();
  });

  it("cancel() stops it the same way", () => {
    const run = createRunSignal(requestWith(), 60_000);
    run.cancel();
    expect(run.signal.reason).toMatchObject({ name: "AbortError" });
    run.dispose();
  });

  it("aborts as a timeout once the time is up, and not before", () => {
    vi.useFakeTimers();
    const run = createRunSignal(requestWith(), 280_000);
    vi.advanceTimersByTime(279_999);
    expect(run.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(run.signal.aborted).toBe(true);
    expect(run.signal.reason).toMatchObject({ name: "TimeoutError" });
    run.dispose();
  });

  it("keeps the first cause", () => {
    vi.useFakeTimers();
    const stopped = createRunSignal(requestWith(), 1000);
    stopped.cancel();
    vi.advanceTimersByTime(5000);
    expect(stopped.signal.reason).toMatchObject({ name: "AbortError" });

    const client = new AbortController();
    const timedOut = createRunSignal(requestWith(client.signal), 1000);
    vi.advanceTimersByTime(1000);
    client.abort();
    timedOut.cancel();
    expect(timedOut.signal.reason).toMatchObject({ name: "TimeoutError" });
  });

  it("dispose() frees the timer and stops listening to the request", () => {
    vi.useFakeTimers();
    const client = new AbortController();
    const run = createRunSignal(requestWith(client.signal), 1000);
    expect(vi.getTimerCount()).toBe(1);

    run.dispose();
    expect(vi.getTimerCount()).toBe(0);
    client.abort();
    vi.advanceTimersByTime(5000);
    expect(run.signal.aborted).toBe(false);
  });

  it("still hears the request's abort after a garbage collection, when nobody else holds the request", async () => {
    const client = new AbortController();
    // The Request is created inside the call: only the returned object can
    // keep it alive.
    const run = (() => createRunSignal(requestWith(client.signal), 60_000))();
    await collectGarbage();

    client.abort();
    expect(run.signal.aborted).toBe(true);
    run.dispose();
  });

  it("documents the trap: a request's signal alone goes deaf once the request is collected", async () => {
    const client = new AbortController();
    const orphan = (() => requestWith(client.signal).signal)();
    await collectGarbage();

    client.abort();
    // This is why createRunSignal holds the request itself.
    expect(orphan.aborted).toBe(false);
  });
});
