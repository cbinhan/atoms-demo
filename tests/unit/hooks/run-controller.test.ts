import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { quotaSnapshot, refreshQuota } from "@/hooks/use-quota";
import { RunController } from "@/hooks/use-run";
import { jsonError } from "@/lib/api-error";
import { RATE_LIMITED_TEXT, type QuotaDTO } from "@/lib/ratelimit";
import type { RunEvent, WorkspaceDTO } from "@/lib/sse/events";
import { createWorkspaceStore, LOCAL_USER_MESSAGE_ID } from "@/stores/workspace-store";

/** How the workspace reacts when the server refuses a run for the quota. */

const at = "2026-06-01T08:00:00.000Z";
const PROJECT_ID = "7b0f5a0e-58a5-4d4e-9d7c-2f6f3a1b9c10";

const workspace: WorkspaceDTO = {
  project: {
    id: PROJECT_ID,
    title: "记账本",
    icon: null,
    plan: null,
    currentVersionId: null,
    slug: null,
    publishedVersionId: null,
    publishedAt: null,
    createdAt: at,
    updatedAt: at,
  },
  messages: [],
  version: null,
  files: null,
  versions: [],
  activeRun: null,
};

const usedUp: QuotaDTO = { remaining: 0, blocked: "rate_limited", resetsAt: "2026-06-02T00:00:00.000Z" };

let quotaAnswer: QuotaDTO;
const requests: string[] = [];

beforeEach(() => {
  requests.length = 0;
  quotaAnswer = usedUp;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      requests.push(url);
      if (url === "/api/quota") return Response.json(quotaAnswer);
      return jsonError("rate_limited", RATE_LIMITED_TEXT, { headers: { "Retry-After": "60" } });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("RunController: a run refused for the quota", () => {
  it("shows the reason without a retry, goes back to idle, and refreshes the count", async () => {
    const store = createWorkspaceStore(workspace);
    const controller = new RunController(store, PROJECT_ID);

    controller.start({ trigger: "message", message: "再加一个功能" });
    await vi.waitFor(() => expect(store.getState().notice).not.toBeNull());

    const state = store.getState();
    expect(state.notice).toEqual({ code: "rate_limited", message: RATE_LIMITED_TEXT, request: null });
    expect(state.phase).toBe("idle");
    // What the user typed stays visible above the card.
    expect(state.messages.at(-1)).toMatchObject({ id: LOCAL_USER_MESSAGE_ID, content: "再加一个功能" });
    await vi.waitFor(() => expect(requests).toContain("/api/quota"));
  });

  it("the budget being used up is not retryable either", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === "/api/quota" ? Response.json(usedUp) : jsonError("budget_exceeded", "全站额度用完"),
      ),
    );
    const store = createWorkspaceStore(workspace);
    new RunController(store, PROJECT_ID).start({ trigger: "message", message: "x" });
    await vi.waitFor(() => expect(store.getState().notice).not.toBeNull());
    expect(store.getState().notice?.request).toBeNull();
  });

  it("an internal error keeps its retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url === "/api/quota" ? Response.json(usedUp) : jsonError("internal", "出错了"))),
    );
    const store = createWorkspaceStore(workspace);
    new RunController(store, PROJECT_ID).start({ trigger: "message", message: "x" });
    await vi.waitFor(() => expect(store.getState().notice).not.toBeNull());
    expect(store.getState().notice?.request).toEqual({ trigger: "message", message: "x" });
  });
});

describe("RunController: the count after a run", () => {
  const sse = (events: RunEvent[]) =>
    new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" },
    });
  const quotaRequests = () => requests.filter((url) => url === "/api/quota").length;

  it("asks again once the run has ended: a failure without a version is given back", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requests.push(url);
        if (url === "/api/quota") return Response.json(quotaAnswer);
        return sse([
          { type: "run.started", runId: "r1" },
          { type: "run.failed", runId: "r1", error: { code: "llm_error", message: "模型出错了", retryable: true } },
        ]);
      }),
    );
    const store = createWorkspaceStore(workspace);
    new RunController(store, PROJECT_ID).start({ trigger: "message", message: "x" });
    // Once when the server accepted the run, once when it ended.
    await vi.waitFor(() => expect(quotaRequests()).toBe(2));
    expect(store.getState().phase).toBe("idle");
  });

  it("asks again after waiting for a run whose stream broke off", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requests.push(url);
        if (url === "/api/quota") return Response.json(quotaAnswer);
        if (url === `/api/projects/${PROJECT_ID}`) return Response.json(workspace);
        return sse([{ type: "run.started", runId: "r1" }]);
      }),
    );
    const store = createWorkspaceStore(workspace);
    new RunController(store, PROJECT_ID).start({ trigger: "message", message: "x" });
    await vi.waitFor(() => expect(requests).toContain(`/api/projects/${PROJECT_ID}`), { timeout: 3000 });
    await vi.waitFor(() => expect(quotaRequests()).toBe(2));
  });
});

describe("refreshQuota", () => {
  it("keeps the newest answer when two refreshes overlap", async () => {
    let resolveFirst: (response: Response) => void = () => {};
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(async () => Response.json({ ...usedUp, remaining: 7, blocked: null }));
    vi.stubGlobal("fetch", fetch);

    const first = refreshQuota();
    await refreshQuota();
    resolveFirst(Response.json({ ...usedUp, remaining: 1, blocked: null }));
    await first;

    expect(quotaSnapshot()?.remaining).toBe(7);

    // A failed refresh leaves what is shown alone.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    await refreshQuota();
    expect(quotaSnapshot()?.remaining).toBe(7);
  });
});
