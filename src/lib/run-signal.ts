/**
 * The signal that ends a run (SPEC §6.3): the client went away, or the soft
 * timeout fired. `signal.reason.name` tells them apart: "AbortError" for the
 * first, "TimeoutError" for the second.
 *
 * Built by hand rather than with `AbortSignal.any`, which only holds its
 * sources weakly, and with a strong hold on the request. A `Request` follows
 * the signal it was created with only while the `Request` object itself is
 * alive; once it has been garbage collected, its `signal` never aborts. A run
 * outlives the handler that started it, so nothing else would keep the
 * request alive, and a disconnect in the middle of a long generation would
 * go unnoticed.
 */

export type RunSignal = {
  signal: AbortSignal;
  /** Stops the run as if the client had gone away. */
  cancel: () => void;
  /** Frees the timer and the listener. Call it when the run is over. */
  dispose: () => void;
  /** Held on purpose until this object is dropped; see above. */
  request: Request;
};

export function createRunSignal(request: Request, timeoutMs: number): RunSignal {
  const controller = new AbortController();

  // The first cause wins: aborting an aborted controller changes nothing.
  const cancel = () => {
    controller.abort(new DOMException("The client went away.", "AbortError"));
  };
  const timer = setTimeout(() => {
    controller.abort(new DOMException("The run took too long.", "TimeoutError"));
  }, timeoutMs);

  if (request.signal.aborted) cancel();
  else request.signal.addEventListener("abort", cancel, { once: true });

  return {
    signal: controller.signal,
    cancel,
    dispose: () => {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", cancel);
    },
    request,
  };
}
