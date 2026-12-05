"use client";

import { createContext, useContext } from "react";

import type { RunRequest } from "@/lib/agents/schemas";
import { refreshQuota } from "@/hooks/use-quota";
import { readApiError } from "@/lib/api-error";
import { readRunEvents } from "@/lib/sse/client";
import { isTerminalEvent, type RunErrorCode, type RunEvent, type WorkspaceDTO } from "@/lib/sse/events";
import type { WorkspaceStore } from "@/stores/workspace-store";

/**
 * Starts and stops runs for one workspace (SPEC §6.3) and keeps the store in
 * step with the server.
 *
 * A run belongs to the controller, not to a component's effects, so React's
 * development double-mount and a workspace that is merely hidden cannot stop
 * a generation by accident.
 */

/** Events are applied in batches, so a fast stream does not re-render per token. */
const FLUSH_INTERVAL_MS = 50;
/**
 * First check after a stop. The server marks the run cancelled as soon as it
 * sees the disconnect, so the composer is usually free again on this check.
 */
const SETTLE_FIRST_DELAY_MS = 200;
const SETTLE_MAX_DELAY_MS = 3000;
/** A run that is still running after this long counts as dead on the server. */
const SETTLE_GIVE_UP_MS = 7 * 60 * 1000;

const pendingKey = (projectId: string) => `atoms:pending:${projectId}`;

/** Hands the first prompt from the home page to the workspace. */
export function storePendingPrompt(projectId: string, prompt: string): void {
  try {
    window.sessionStorage.setItem(pendingKey(projectId), prompt);
  } catch {
    // Storage is unavailable: the workspace opens without starting a run.
  }
}

/** Reads the prompt and removes it, so that a reload cannot start it again. */
export function takePendingPrompt(projectId: string): string | null {
  try {
    const key = pendingKey(projectId);
    const prompt = window.sessionStorage.getItem(key);
    if (prompt !== null) window.sessionStorage.removeItem(key);
    return prompt;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Refusals that sending the same request again cannot change, today. */
const NOT_RETRYABLE: ReadonlySet<RunErrorCode> = new Set([
  "validation_error",
  "not_found",
  "rate_limited",
  "budget_exceeded",
]);

export class RunController {
  /** Changes whenever a new run or a new wait starts; older work then gives up. */
  private generation = 0;
  private abort: AbortController | null = null;

  constructor(
    private readonly store: WorkspaceStore,
    private readonly projectId: string,
  ) {}

  /**
   * Sends a request and follows the run to its end. Not while a run or a
   * restore is going on: either would change what the run starts from.
   */
  start = (request: RunRequest): void => {
    const { phase, restoringId } = this.store.getState();
    if (phase !== "idle" || restoringId !== null) return;
    void this.follow(request);
  };

  /** Stops the run in progress; the server cancels it when the request ends. */
  stop = (): void => {
    if (!this.abort) return;
    this.store.getState().setStopping();
    this.abort.abort();
  };

  /** Waits for a run this tab does not follow to finish on the server. */
  settle = (): void => {
    if (this.abort) return;
    void this.waitForServer(++this.generation);
  };

  private async follow(request: RunRequest): Promise<void> {
    const generation = ++this.generation;
    const current = () => generation === this.generation;
    const controller = new AbortController();
    this.abort = controller;
    this.store.getState().beginRun(request);

    let finished = false;
    let refused = false;
    const queue: RunEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (queue.length === 0 || !current()) return;
      this.store.getState().applyEvents(queue.splice(0));
    };

    try {
      const response = await fetch(`/api/projects/${this.projectId}/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
        signal: controller.signal,
      });
      if (!current()) return;
      // Accepted or refused, the count for today may have changed.
      void refreshQuota();

      if (!response.ok || !response.body) {
        refused = true;
        const error = await readApiError(response);
        if (!current()) return;
        const code = error?.code ?? "internal";
        this.store.getState().requestFailed({
          code,
          message: error?.message ?? `请求失败（${response.status}），请稍后重试。`,
          request: NOT_RETRYABLE.has(code) ? null : request,
        });
        if (code === "busy") void this.waitForServer(generation);
        return;
      }

      for await (const event of readRunEvents(response.body)) {
        if (!current()) return;
        queue.push(event);
        if (isTerminalEvent(event)) {
          finished = true;
          flush();
        } else {
          timer ??= setTimeout(flush, FLUSH_INTERVAL_MS);
        }
      }
    } catch {
      // Stopped by the user, or the connection failed: handled below.
    } finally {
      if (this.abort === controller) this.abort = null;
    }

    if (!current() || refused) return;
    flush();
    if (finished) {
      // A run that failed without a version is given back.
      void refreshQuota();
      return;
    }

    const stoppedByUser = controller.signal.aborted;
    this.store.getState().streamEnded();
    if (!stoppedByUser) {
      this.store.getState().setNotice({
        code: "internal",
        message: "和服务器的连接中断了，这次生成没有完成。",
        request,
      });
    }
    await this.waitForServer(generation);
  }

  /** Polls until no run is active, then takes over the server's state. */
  private async waitForServer(generation: number): Promise<void> {
    const startedAt = Date.now();
    let delay = SETTLE_FIRST_DELAY_MS;

    for (;;) {
      await sleep(delay);
      if (generation !== this.generation) return;
      delay = Math.min(delay * 1.5, SETTLE_MAX_DELAY_MS);

      let workspace: WorkspaceDTO | null = null;
      try {
        const response = await fetch(`/api/projects/${this.projectId}`, { cache: "no-store" });
        if (response.ok) workspace = (await response.json()) as WorkspaceDTO;
      } catch {
        // Offline for a moment: try again.
      }
      if (generation !== this.generation) return;

      const gaveUp = Date.now() - startedAt > SETTLE_GIVE_UP_MS;
      if (workspace && (!workspace.activeRun || gaveUp)) {
        this.store.getState().applySnapshot({ ...workspace, activeRun: null });
        void refreshQuota();
        return;
      }
      if (gaveUp) return;
    }
  }
}

export const RunControllerContext = createContext<RunController | null>(null);

/** `start` and `stop` for the workspace this component is in. */
export function useRun(): Pick<RunController, "start" | "stop"> {
  const controller = useContext(RunControllerContext);
  if (!controller) throw new Error("useRun must be used inside a workspace");
  return controller;
}
