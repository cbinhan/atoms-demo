import "server-only";

import { evaluate, runAlexRound, truncatedIssue, type AlexRound } from "@/lib/agents/alex";
import { normalizeDecision, settleIntent } from "@/lib/agents/mike";
import { mergePlan } from "@/lib/agents/plan";
import {
  mikeOutputLenientSchema,
  mikeOutputSchema,
  type MikeDecision,
  type RunRequest,
} from "@/lib/agents/schemas";
import { AgentTurn, type TurnIo } from "@/lib/agents/turn";
import {
  buildAlexContext,
  buildMikeContext,
  buildRepairContext,
  recentTurns,
  type RecentTurn,
} from "@/lib/context/builder";
import type { FinalRunStatus, NewMessage, Repo } from "@/lib/db/repo";
import { addUsage, LlmError, ZERO_USAGE, type Llm, type LlmUsage } from "@/lib/llm/types";
import type { FileMap } from "@/lib/protocol/apply-changes";
import type { Issue } from "@/lib/runtime/bridge-messages";
import type {
  MessageDTO,
  ProjectDTO,
  RunErrorCode,
  RunErrorInfo,
  RunEvent,
  VersionSource,
} from "@/lib/sse/events";

/**
 * The run pipeline (SPEC §5.3, §6.3): Mike decides, Alex writes, the result
 * is checked, repaired once if needed, and stored as a version.
 *
 * Everything it touches is injected, so it runs unchanged against the real
 * models and database or against fakes in tests.
 */

/** A repair is skipped when less than this is left before the deadline. */
export const MIN_REPAIR_BUDGET_MS = 90_000;

export const STOPPED_TEXT = "已停止";
const EDIT_UNAVAILABLE_TEXT = "（修改已有应用的能力将在下一步开放，这一次没有改动代码。）";
const DEFAULT_SUMMARY = "生成了应用的第一个版本。";

export type RunDeps = {
  llm: Llm;
  repo: Repo;
  emit: (event: RunEvent) => void;
  /** Aborted by the user (any reason) or by the soft timeout (`TimeoutError`). */
  signal: AbortSignal;
  newId?: () => string;
  now?: () => number;
  /** When the soft timeout fires, as epoch milliseconds. */
  deadline?: number;
  log?: (line: string) => void;
};

export type RunInput = {
  runId: string;
  project: ProjectDTO;
  request: RunRequest;
  /** The user's message, already stored together with the run. */
  userMessage: MessageDTO | null;
};

export type RunOutcome = {
  status: FinalRunStatus;
  versionId?: string;
  error?: RunErrorInfo;
  tokensIn: number;
  tokensOut: number;
};

/** A failure with a message meant for the user. */
export class RunError extends Error {
  readonly info: RunErrorInfo;

  constructor(code: RunErrorCode, message: string, retryable: boolean) {
    super(message);
    this.name = "RunError";
    this.info = { code, message, retryable };
  }
}

function isTimeout(signal: AbortSignal): boolean {
  return signal.aborted && (signal.reason as { name?: unknown } | undefined)?.name === "TimeoutError";
}

/** Everything one run shares between its stages. */
class RunState {
  readonly newId: () => string;
  readonly now: () => number;
  readonly startedAt: number;
  usage: LlmUsage = ZERO_USAGE;
  readonly models = new Set<string>();

  private lastTimestamp: number;
  private stepCount = 0;

  constructor(
    readonly input: RunInput,
    readonly deps: RunDeps,
  ) {
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.now = deps.now ?? Date.now;
    this.startedAt = this.now();
    this.lastTimestamp = input.userMessage ? Date.parse(input.userMessage.createdAt) : 0;
  }

  get turnIo(): TurnIo {
    return {
      emit: this.deps.emit,
      newId: this.newId,
      now: this.now,
      nextStepId: () => `s${++this.stepCount}`,
    };
  }

  /** Strictly increasing, so that messages of one run keep their order. */
  timestamp(): Date {
    this.lastTimestamp = Math.max(this.now(), this.lastTimestamp + 1);
    return new Date(this.lastTimestamp);
  }

  count(turn: AgentTurn): void {
    this.usage = addUsage(this.usage, turn.usage);
    if (turn.model) this.models.add(turn.model);
  }

  totals() {
    return {
      tokensIn: this.usage.tokensIn,
      tokensOut: this.usage.tokensOut,
      finishedAt: new Date(this.now()),
    };
  }

  agentMessage(turn: AgentTurn, fields: Pick<NewMessage, "kind" | "content" | "data">): NewMessage {
    return {
      id: turn.messageId,
      projectId: this.input.project.id,
      runId: this.input.runId,
      role: "agent",
      agent: turn.agent,
      steps: turn.snapshot(),
      meta: turn.meta(),
      createdAt: this.timestamp(),
      ...fields,
    };
  }

  systemMessage(fields: Pick<NewMessage, "kind" | "content" | "data">): NewMessage {
    return {
      id: this.newId(),
      projectId: this.input.project.id,
      runId: this.input.runId,
      role: "system",
      agent: null,
      steps: null,
      meta: null,
      createdAt: this.timestamp(),
      ...fields,
    };
  }
}

type Loaded = {
  files: FileMap;
  versionNumber: number | null;
  turns: RecentTurn[];
};

async function loadProjectState(state: RunState): Promise<Loaded> {
  const { project, runId } = state.input;
  const { repo } = state.deps;
  const [messages, current] = await Promise.all([
    repo.listMessages(project.id),
    project.currentVersionId ? repo.getVersion(project.id, project.currentVersionId) : null,
  ]);
  return {
    files: current?.files ?? {},
    versionNumber: current?.version.number ?? null,
    turns: recentTurns(messages, runId),
  };
}

// ---------------------------------------------------------------------------
// Mike
// ---------------------------------------------------------------------------

type MikeResult = { decision: MikeDecision; project: ProjectDTO };

async function runMike(state: RunState, loaded: Loaded, userMessage: string): Promise<MikeResult> {
  const { llm, repo, emit, signal } = state.deps;
  let { project } = state.input;
  const turn = new AgentTurn("mike", state.turnIo);

  const planning = turn.step("plan", "理解需求，制定计划");
  const context = buildMikeContext({
    plan: project.plan,
    files: loaded.files,
    versionNumber: loaded.versionNumber,
    turns: loaded.turns,
    userMessage,
  });

  let decision: MikeDecision;
  try {
    const result = await llm.generateObject({
      agent: "mike",
      purpose: "plan",
      system: context.system,
      prompt: context.prompt,
      userMessage,
      signal,
      schema: mikeOutputSchema,
      lenientSchema: mikeOutputLenientSchema,
    });
    turn.addUsage(result.usage, result.model);
    decision = settleIntent(normalizeDecision(result.object), {
      hasVersion: loaded.versionNumber !== null,
      userMessage,
    });
  } finally {
    state.count(turn);
  }
  signal.throwIfAborted();
  turn.finish(planning, "done");
  turn.say(decision.reply);

  let message: NewMessage;
  if (decision.intent === "create") {
    const title = decision.title ?? project.title;
    const icon = decision.icon ?? project.icon;
    project = await repo.updateProject(project.id, {
      title,
      icon,
      plan: mergePlan(null, decision, null),
    });
    emit({
      type: "project.updated",
      project: {
        title: project.title,
        icon: project.icon,
        plan: project.plan,
        updatedAt: project.updatedAt,
      },
    });
    message = state.agentMessage(turn, {
      kind: "plan",
      content: turn.content,
      data: {
        type: "plan",
        title,
        icon,
        requirements: decision.requirements,
        files: decision.files ?? [],
        brief: decision.brief,
      },
    });
  } else {
    // TODO(step-4): hand an edit over to Alex instead of stopping here.
    if (decision.intent === "edit") turn.say(EDIT_UNAVAILABLE_TEXT);
    message = state.agentMessage(turn, { kind: "text", content: turn.content, data: null });
  }

  emit({ type: "agent.completed", message: await repo.insertMessage(message) });
  return { decision, project };
}

// ---------------------------------------------------------------------------
// Alex
// ---------------------------------------------------------------------------

type AlexInput = {
  project: ProjectDTO;
  loaded: Loaded;
  decision: MikeDecision;
  userMessage: string;
  source: VersionSource;
};

function describeCount(errors: readonly Issue[]): string {
  return `发现 ${errors.length} 个问题`;
}

async function runAlex(state: RunState, input: AlexInput): Promise<string> {
  const { llm, repo, emit, signal, deadline } = state.deps;
  const { project, loaded, decision, userMessage } = input;
  const turn = new AgentTurn("alex", state.turnIo);
  const roundDeps = { llm, turn, emit, signal };

  // The turn's tokens are added to the run exactly once, whether it ends in
  // a commit or in a failure.
  let counted = false;
  const countTurn = () => {
    if (counted) return;
    counted = true;
    state.count(turn);
  };

  try {
    // Round 1: write.
    const first = await runAlexRound(
      {
        purpose: "write",
        userMessage,
        context: buildAlexContext({
          plan: project.plan,
          files: loaded.files,
          turns: loaded.turns,
          brief: decision.brief,
          userMessage,
          targetFiles: decision.targetFiles,
        }),
      },
      roundDeps,
    );
    if (first.changes.length === 0) {
      throw new RunError("llm_error", "Alex 没有产出任何文件，请重试，或者换一种说法描述需求。", true);
    }

    const outputIssues = (round: AlexRound, truncated: ReadonlySet<string>) => [
      ...round.issues,
      ...[...truncated].map(truncatedIssue),
    ];

    const truncated = new Set(first.truncated);
    let changes = first.changes;
    const checking = turn.step("check", "自检：语法与文件引用");
    let result = evaluate(loaded.files, changes, outputIssues(first, truncated));

    if (result.errors.length === 0) {
      turn.finish(checking, "done", "没有发现问题");
    } else {
      const timeLeft = deadline === undefined ? Infinity : deadline - state.now();
      if (timeLeft < MIN_REPAIR_BUDGET_MS) {
        turn.finish(checking, "error", `${describeCount(result.errors)}，剩余时间不够修复`);
      } else {
        turn.finish(checking, "error", describeCount(result.errors));

        // Round 2: one repair (SPEC §5.3).
        const fixing = turn.step("fix", `修复 ${result.errors.length} 个问题`);
        let second: AlexRound | null = null;
        try {
          second = await runAlexRound(
            {
              purpose: "repair",
              userMessage,
              context: buildRepairContext({
                plan: project.plan,
                files: result.files,
                issues: result.errors,
              }),
            },
            roundDeps,
          );
        } catch (error) {
          // The user stopped the run: nothing is kept. Any other failure,
          // the timeout included, still leaves the first round worth keeping.
          if (signal.aborted && !isTimeout(signal)) throw error;
          turn.finish(fixing, "error", "修复没有完成");
        }

        if (second) {
          turn.finish(fixing, "done");
          for (const path of second.completed) truncated.delete(path);
          for (const path of second.truncated) truncated.add(path);
          changes = [...changes, ...second.changes];

          const rechecking = turn.step("check", "再次自检");
          result = evaluate(loaded.files, changes, outputIssues(second, truncated));
          if (result.errors.length === 0) turn.finish(rechecking, "done", "没有发现问题");
          else turn.finish(rechecking, "error", `仍有 ${result.errors.length} 个问题`);
        }
      }
    }

    if (result.overLimit) {
      const reason = result.errors.find((issue) => issue.kind === "contract")?.message ?? "";
      throw new RunError("llm_error", `生成的文件超出了运行时限制，无法保存：${reason}`, true);
    }
    // Stopping is honoured up to here. The timeout is not: the work is done
    // and only needs saving.
    if (signal.aborted && !isTimeout(signal)) signal.throwIfAborted();

    // Commit: from here on the run finishes whatever happens to the signal.
    countTurn();
    const summary = first.summary ?? DEFAULT_SUMMARY;
    const issues = result.errors;
    const versionId = state.newId();
    const number = await repo.nextVersionNumber(project.id);
    const alexMessage = state.agentMessage(turn, {
      kind: "code",
      content: turn.content,
      data: { type: "code", summary, versionId, versionNumber: number, issues },
    });
    const versionCard = state.systemMessage({
      kind: "version",
      content: summary,
      data: { type: "version", versionId, number, source: input.source },
    });

    const committed = await repo.commitVersion({
      runId: state.input.runId,
      projectId: project.id,
      version: {
        id: versionId,
        number,
        files: result.files,
        summary,
        source: input.source,
        issues: issues.length > 0 ? issues : null,
        createdAt: versionCard.createdAt,
      },
      plan: mergePlan(project.plan, null, Object.keys(result.files)),
      messages: [alexMessage, versionCard],
      totals: state.totals(),
    });

    const [storedAlex, storedCard] = committed.messages;
    emit({ type: "agent.completed", message: storedAlex });
    emit({ type: "version.created", version: committed.version, files: result.files });
    emit({ type: "message.created", message: storedCard });
    emit({
      type: "project.updated",
      project: {
        currentVersionId: committed.project.currentVersionId,
        plan: committed.project.plan,
        updatedAt: committed.project.updatedAt,
      },
    });
    return versionId;
  } catch (error) {
    // Tokens of a turn that did not reach the commit still count.
    countTurn();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

/** Runs the agents. Returns the id of the new version, if one was created. */
async function runAgents(state: RunState): Promise<string | undefined> {
  const { request } = state.input;
  const { repo, signal } = state.deps;

  if (request.trigger === "fix") {
    // TODO(step-4): skip Mike and build Alex's brief from the issues.
    throw new RunError("validation_error", "修复运行错误的能力将在下一步开放。", false);
  }
  const userMessage = request.message;

  signal.throwIfAborted();
  const loaded = await loadProjectState(state);
  signal.throwIfAborted();

  const { decision, project } = await runMike(state, loaded, userMessage);
  if (decision.intent !== "create") {
    // A question, or an edit that Step 3 does not carry out: no version.
    await repo.finishRun(state.input.runId, { status: "succeeded", ...state.totals() });
    return undefined;
  }

  signal.throwIfAborted();
  return runAlex(state, { project, loaded, decision, userMessage, source: "generate" });
}

function toErrorInfo(error: unknown, signal: AbortSignal): RunErrorInfo {
  if (isTimeout(signal)) {
    return { code: "timeout", message: "生成时间太长，已超时。请重试，或者把需求描述得简单一些。", retryable: true };
  }
  if (error instanceof RunError) return error.info;
  if (error instanceof LlmError) {
    return { code: "llm_error", message: error.message, retryable: error.retryable };
  }
  return { code: "internal", message: "服务器出错了，请重试。", retryable: true };
}

function describeUnexpected(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.slice(0, 500).replace(/postgres(?:ql)?:\/\/\S+/gi, "postgres://[redacted]");
}

/**
 * Runs one run to its end and reports it through `deps.emit`. Never rejects:
 * every outcome, including a failure to record the outcome, ends with a
 * terminal event.
 */
export async function executeRun(input: RunInput, deps: RunDeps): Promise<RunOutcome> {
  const state = new RunState(input, deps);
  const { emit, repo, signal } = deps;
  const { runId } = input;
  let outcome: RunOutcome;

  emit({ type: "run.started", runId });
  if (input.userMessage) emit({ type: "message.created", message: input.userMessage });

  try {
    const versionId = await runAgents(state);
    outcome = { status: "succeeded", versionId, ...state.usage };
    emit({ type: "run.completed", runId, ...(versionId ? { versionId } : {}) });
  } catch (error) {
    const cancelled = signal.aborted && !isTimeout(signal);
    const info = cancelled ? undefined : toErrorInfo(error, signal);
    if (info?.code === "internal") {
      console.error(`[run] ${runId} failed unexpectedly: ${describeUnexpected(error)}`);
    }

    const message = cancelled
      ? state.systemMessage({
          kind: "text",
          content: STOPPED_TEXT,
          data: { type: "notice", notice: "cancelled" },
        })
      : state.systemMessage({
          kind: "error",
          content: info?.message ?? "",
          data: {
            type: "error",
            code: info?.code ?? "internal",
            retryable: info?.retryable ?? true,
            request: input.request,
          },
        });

    try {
      const stored = await repo.finishRun(runId, {
        status: cancelled ? "cancelled" : "failed",
        error: info ? `${info.code}: ${info.message}` : null,
        message,
        ...state.totals(),
      });
      if (stored) emit({ type: "message.created", message: stored });
    } catch (finishError) {
      // The run stays `running` until it counts as a zombie; the client still
      // has to be told that it is over.
      console.error(`[run] ${runId} could not be finalised: ${describeUnexpected(finishError)}`);
    }

    if (cancelled) {
      outcome = { status: "cancelled", ...state.usage };
      emit({ type: "run.cancelled", runId });
    } else {
      const failure = info ?? toErrorInfo(error, signal);
      outcome = { status: "failed", error: failure, ...state.usage };
      emit({ type: "run.failed", runId, error: failure });
    }
  }

  const log = deps.log ?? console.log;
  log(
    JSON.stringify({
      event: "run",
      runId,
      projectId: input.project.id,
      trigger: input.request.trigger,
      status: outcome.status,
      ...(outcome.error ? { error: outcome.error.code } : {}),
      durationMs: state.now() - state.startedAt,
      tokensIn: outcome.tokensIn,
      tokensOut: outcome.tokensOut,
      models: [...state.models],
    }),
  );
  return outcome;
}
