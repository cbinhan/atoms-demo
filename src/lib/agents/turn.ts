import { addUsage, ZERO_USAGE, type LlmUsage } from "@/lib/llm/types";
import type {
  ActivityStep,
  ActivityStepKind,
  ActivityStepStatus,
  AgentName,
  MessageMeta,
  RunEvent,
} from "@/lib/sse/events";

/**
 * One agent's message while it is being produced: its id, its activity steps
 * and its explanatory text, each change announced as a run event so that the
 * client sees the same thing that will be stored at the end.
 */

export type TurnIo = {
  emit: (event: RunEvent) => void;
  newId: () => string;
  now: () => number;
  /** Ids unique within the run, also across agents. */
  nextStepId: () => string;
};

/**
 * Characters per token when a call's usage has to be guessed. Generated code
 * runs at roughly 3.5–4 characters per token; 3 overestimates on purpose, as
 * the guess counts against the daily budget (SPEC §10).
 */
export const ESTIMATED_CHARS_PER_TOKEN = 3;

const estimateTokens = (chars: number) => Math.ceil(chars / ESTIMATED_CHARS_PER_TOKEN);

export class AgentTurn {
  readonly messageId: string;
  readonly startedAt: number;
  readonly steps: ActivityStep[] = [];
  /** Usage reported by the model for the calls that finished. */
  usage: LlmUsage = ZERO_USAGE;
  model: string | null = null;

  /**
   * Characters of the model call in progress, if any. A streamed call that
   * breaks off (stopped, failed, timed out) never reports its usage, but the
   * provider still bills what was sent and written; these give an estimate.
   */
  private pendingCall: { promptChars: number; outputChars: number } | null = null;

  private readonly segments: string[] = [];

  constructor(
    readonly agent: AgentName,
    private readonly io: TurnIo,
  ) {
    this.messageId = io.newId();
    this.startedAt = io.now();
    io.emit({ type: "agent.started", agent, messageId: this.messageId });
  }

  /** Starts a step in the `running` state. */
  step(kind: ActivityStepKind, label: string): ActivityStep {
    const step: ActivityStep = { id: this.io.nextStepId(), kind, label, status: "running" };
    this.steps.push(step);
    this.announce(step);
    return step;
  }

  finish(step: ActivityStep, status: Exclude<ActivityStepStatus, "running">, detail?: string): void {
    step.status = status;
    if (detail !== undefined) step.detail = detail;
    this.announce(step);
  }

  /** Adds a paragraph of explanatory text. */
  say(text: string): void {
    const paragraph = text.trim();
    if (!paragraph) return;
    const delta = this.segments.length > 0 ? `\n\n${paragraph}` : paragraph;
    this.segments.push(paragraph);
    this.io.emit({ type: "agent.delta", messageId: this.messageId, text: delta });
  }

  get content(): string {
    return this.segments.join("\n\n");
  }

  /** A model call starts: until it reports its usage, `spent` estimates it. */
  beginCall(promptChars: number): void {
    this.pendingCall = { promptChars, outputChars: 0 };
  }

  /** Output received so far by the call in progress. */
  addOutputChars(chars: number): void {
    if (this.pendingCall) this.pendingCall.outputChars += chars;
  }

  /** The usage the model reported; it replaces the estimate of the call in progress. */
  addUsage(usage: LlmUsage, model: string): void {
    this.usage = addUsage(this.usage, usage);
    this.model = model;
    this.pendingCall = null;
  }

  /**
   * What this turn has cost: the reported usage plus an estimate for a call
   * that has not reported (yet, or ever). This is what the run records. A
   * call counts once output has arrived, i.e. the model has read the prompt;
   * one that failed before that (a refused key, a network error) most likely
   * cost nothing.
   */
  get spent(): LlmUsage {
    if (!this.pendingCall || this.pendingCall.outputChars === 0) return this.usage;
    return addUsage(this.usage, {
      tokensIn: estimateTokens(this.pendingCall.promptChars),
      tokensOut: estimateTokens(this.pendingCall.outputChars),
    });
  }

  meta(): MessageMeta {
    return {
      ...(this.model ? { model: this.model } : {}),
      durationMs: Math.max(0, this.io.now() - this.startedAt),
      tokensIn: this.usage.tokensIn,
      tokensOut: this.usage.tokensOut,
    };
  }

  /** A copy of the steps, safe to store. */
  snapshot(): ActivityStep[] {
    return this.steps.map((step) => ({ ...step }));
  }

  private announce(step: ActivityStep): void {
    // A copy, so that later changes to the step do not rewrite sent events.
    this.io.emit({ type: "agent.step", messageId: this.messageId, step: { ...step } });
  }
}
