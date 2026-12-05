import { describe, expect, it } from "vitest";

import { AgentTurn, ESTIMATED_CHARS_PER_TOKEN } from "@/lib/agents/turn";

/** What a turn counts towards the run when a model call never reports its usage. */

function turn() {
  let id = 0;
  return new AgentTurn("alex", {
    emit: () => {},
    newId: () => `id-${++id}`,
    now: () => 0,
    nextStepId: () => `s${++id}`,
  });
}

describe("AgentTurn usage", () => {
  it("estimates a call that has produced output but not reported", () => {
    const t = turn();
    t.beginCall(3000);
    t.addOutputChars(30);
    t.addOutputChars(1);
    expect(t.spent).toEqual({
      tokensIn: Math.ceil(3000 / ESTIMATED_CHARS_PER_TOKEN),
      tokensOut: Math.ceil(31 / ESTIMATED_CHARS_PER_TOKEN),
    });
  });

  it("does not count a call before its first output", () => {
    const t = turn();
    t.beginCall(3000);
    expect(t.spent).toEqual({ tokensIn: 0, tokensOut: 0 });
  });

  it("replaces the estimate with the reported usage", () => {
    const t = turn();
    t.beginCall(3000);
    t.addOutputChars(900);
    t.addUsage({ tokensIn: 800, tokensOut: 250 }, "model-a");
    expect(t.spent).toEqual({ tokensIn: 800, tokensOut: 250 });
  });

  it("adds a second call's estimate to the first call's reported usage", () => {
    const t = turn();
    t.beginCall(10);
    t.addOutputChars(10);
    t.addUsage({ tokensIn: 100, tokensOut: 50 }, "model-a");
    t.beginCall(30);
    t.addOutputChars(3);
    expect(t.spent).toEqual({ tokensIn: 110, tokensOut: 51 });
  });

  it("the stored message shows only reported usage", () => {
    const t = turn();
    t.beginCall(3000);
    t.addOutputChars(300);
    expect(t.meta()).toMatchObject({ tokensIn: 0, tokensOut: 0 });
  });
});
