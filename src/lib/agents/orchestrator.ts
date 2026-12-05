import "server-only";

import { evaluate, runAlexRound, truncatedIssue, type AlexRound } from "@/lib/agents/alex";
import { fixRequestText } from "@/lib/agents/fix-request";
import { normalizeDecision, settleIntent } from "@/lib/agents/mike";
import { mergePlan } from "@/lib/agents/plan";
import {
  mikeOutputLenientSchema,
  mikeOutputSchema,
  type MikeDecision,
  type ProjectPlan,
  type RunRequest,
} from "@/lib/agents/schemas";
import { AgentTurn, type TurnIo } from "@/lib/agents/turn";
import {
  buildAlexContext,
  buildMikeContext,
  buildRepairContext,
  recentHistory,
  type LlmPrompt,
  type RecentTurn,
  type RestoreNote,
} from "@/lib/context/builder";
import type { FinalRunStatus, NewMessage, Repo } from "@/lib/db/repo";
import { addUsage, LlmError, ZERO_USAGE, type Llm, type LlmUsage } from "@/lib/llm/types";
import type { FileMap } from "@/lib/protocol/apply-changes";
import { describeErrorForLog } from "@/lib/redact";
import type { Issue } from "@/lib/runtime/bridge-messages";
import type {
  AgentName,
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
export const NO_VERSION_TO_FIX_TEXT = "还没有可以修复的版本。";

/** For a reply without a `<summary>`. */
const DEFAULT_SUMMARY: Record<VersionSource, string> = {
  generate: "生成了应用的第一个版本。",
  edit: "按要求修改了应用。",
  fix: "修复了运行中的问题。",
  restore: "恢复了旧版本。",
};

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
  /**
   * Set once the outcome is being stored as a success. From then on a stop
   * no longer cancels the run: it is either committed in full or not at all.
   */
  committing = false;

  private readonly turns: AgentTurn[] = [];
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

  /** Starts an agent's message. Its tokens count towards the run from now on. */
  newTurn(agent: AgentName): AgentTurn {
    const turn = new AgentTurn(agent, this.turnIo);
    this.turns.push(turn);
    return turn;
  }

  /**
   * Tokens of every model call so far, in any turn: as reported, or estimated
   * for a call that is still streaming or broke off without reporting.
   */
  get usage(): LlmUsage {
    return this.turns.reduce((sum, turn) => addUsage(sum, turn.spent), ZERO_USAGE);
  }

  get models(): string[] {
    const models = new Set<string>();
    for (const turn of this.turns) if (turn.model) models.add(turn.model);
    return [...models];
  }

  /**
   * The point of no return before storing a successful outcome. Throws if
   * the user has stopped the run; afterwards a stop is ignored. The soft
   * timeout does not prevent a commit: the work is done and only needs saving.
   */
  beginCommit(): void {
    const { signal } = this.deps;
    if (signal.aborted && !isTimeout(signal)) signal.throwIfAborted();
    this.committing = true;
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
  restore: RestoreNote | null;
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
    ...recentHistory(messages, runId),
  };
}

// ---------------------------------------------------------------------------
// Mike
// ---------------------------------------------------------------------------

type MikeResult = {
  decision: MikeDecision;
  project: ProjectDTO;
  /**
   * The plan Alex works to: a new one for a create, the current one with the
   * new requirements for an edit. It is only stored together with the
   * version (SPEC §5.3), so a run that fails or is stopped changes no plan.
   */
  plan: ProjectPlan | null;
};

async function runMike(state: RunState, loaded: Loaded, userMessage: string): Promise<MikeResult> {
  const { llm, repo, emit, signal } = state.deps;
  let { project } = state.input;
  const turn = state.newTurn("mike");

  const planning = turn.step("plan", "理解需求，制定计划");
  const context = buildMikeContext({
    plan: project.plan,
    files: loaded.files,
    versionNumber: loaded.versionNumber,
    turns: loaded.turns,
    restore: loaded.restore,
    userMessage,
  });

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
  const decision = settleIntent(normalizeDecision(result.object), {
    hasVersion: loaded.versionNumber !== null,
    userMessage,
  });
  signal.throwIfAborted();
  turn.finish(planning, "done");
  turn.say(decision.reply);

  let message: NewMessage;
  let plan = project.plan;
  if (decision.intent === "create") {
    const title = decision.title ?? project.title;
    const icon = decision.icon ?? project.icon;
    // The name shows before Alex starts; the plan waits for the version.
    project = await repo.updateProject(project.id, { title, icon });
    emit({
      type: "project.updated",
      project: { title: project.title, icon: project.icon, updatedAt: project.updatedAt },
    });
    // A message created after a stop would be dated after the "stopped" note.
    signal.throwIfAborted();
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
    plan = mergePlan(null, decision, null);
  } else {
    // An edit or a question: Mike's reply is all the message has.
    if (decision.intent === "edit") plan = mergePlan(project.plan, decision, null);
    message = state.agentMessage(turn, { kind: "text", content: turn.content, data: null });
  }

  emit({ type: "agent.completed", message: await repo.insertMessage(message) });
  return { decision, project, plan };
}

// ---------------------------------------------------------------------------
// Alex
// ---------------------------------------------------------------------------

type AlexInput = {
  project: ProjectDTO;
  /** The plan the version is built to; stored with it, its files synced. */
  plan: ProjectPlan | null;
  /** The current version's files, which Alex's changes apply to. */
  files: FileMap;
  /** What the first round is asked to do: write (create, edit) or fix. */
  first: {
    purpose: "write" | "repair";
    context: LlmPrompt;
    /** For a fix: the label of a step that lasts as long as the round. */
    fixStep?: string;
  };
  /** The user's words this turn; the mock reads its keywords from here. */
  userMessage: string;
  source: VersionSource;
};

function describeCount(errors: readonly Issue[]): string {
  return `发现 ${errors.length} 个问题`;
}

async function runAlex(state: RunState, input: AlexInput): Promise<string> {
  const { llm, repo, emit, signal, deadline } = state.deps;
  const { project, plan, files: base, userMessage } = input;
  const turn = state.newTurn("alex");
  const roundDeps = { llm, turn, emit, signal };

  {
    // Round 1: write the files, or fix the issues the user sent.
    const requested = input.first.fixStep ? turn.step("fix", input.first.fixStep) : null;
    const first = await runAlexRound(
      { purpose: input.first.purpose, userMessage, context: input.first.context },
      roundDeps,
    );
    if (requested) turn.finish(requested, "done");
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
    let result = evaluate(base, changes, outputIssues(first, truncated));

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
                plan,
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
          result = evaluate(base, changes, outputIssues(second, truncated));
          if (result.errors.length === 0) turn.finish(rechecking, "done", "没有发现问题");
          else turn.finish(rechecking, "error", `仍有 ${result.errors.length} 个问题`);
        }
      }
    }

    if (result.overLimit) {
      const reason = result.errors.find((issue) => issue.kind === "contract")?.message ?? "";
      throw new RunError("llm_error", `生成的文件超出了运行时限制，无法保存：${reason}`, true);
    }
    // Stopping is honoured up to here; from here on the run finishes whatever
    // happens to the signal.
    state.beginCommit();
    const summary = first.summary ?? DEFAULT_SUMMARY[input.source];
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
      plan: mergePlan(plan, null, Object.keys(result.files)),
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
  }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

/** Runs the agents. Returns the id of the new version, if one was created. */
async function runAgents(state: RunState): Promise<string | undefined> {
  const { request } = state.input;
  const { repo, signal } = state.deps;

  signal.throwIfAborted();
  const loaded = await loadProjectState(state);
  signal.throwIfAborted();

  if (request.trigger === "fix") {
    // A fix skips Mike: the issues are the task (SPEC §5.3, §8.6).
    if (loaded.versionNumber === null) {
      throw new RunError("validation_error", NO_VERSION_TO_FIX_TEXT, false);
    }
    const { project } = state.input;
    return runAlex(state, {
      project,
      plan: project.plan,
      files: loaded.files,
      userMessage: state.input.userMessage?.content ?? fixRequestText(request.issues, request.message),
      source: "fix",
      first: {
        purpose: "repair",
        fixStep: `修复 ${request.issues.length} 个问题`,
        context: buildRepairContext({
          plan: project.plan,
          files: loaded.files,
          issues: request.issues,
          origin: "runtime",
          userMessage: request.message,
        }),
      },
    });
  }

  const userMessage = request.message;
  const { decision, project, plan } = await runMike(state, loaded, userMessage);
  if (decision.intent === "question") {
    // Mike's answer is the whole outcome: no version.
    state.beginCommit();
    await repo.finishRun(state.input.runId, { status: "succeeded", ...state.totals() });
    return undefined;
  }

  signal.throwIfAborted();
  return runAlex(state, {
    project,
    plan,
    files: loaded.files,
    userMessage,
    source: decision.intent === "create" ? "generate" : "edit",
    first: {
      purpose: "write",
      context: buildAlexContext({
        plan,
        files: loaded.files,
        turns: loaded.turns,
        restore: loaded.restore,
        brief: decision.brief,
        userMessage,
        targetFiles: decision.targetFiles,
      }),
    },
  });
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

/** The result of storing a run's final status; storing never throws. */
type StoredEnd = { ok: true; message: MessageDTO | null } | { ok: false; cause: unknown };

/**
 * Stores a final status other than success, together with the system message
 * that explains it. The write starts before this function returns, and the
 * returned promise never rejects.
 */
async function storeEnd(
  state: RunState,
  end: { status: "cancelled" } | { status: "failed"; info: RunErrorInfo },
): Promise<StoredEnd> {
  const message =
    end.status === "cancelled"
      ? state.systemMessage({
          kind: "text",
          content: STOPPED_TEXT,
          data: { type: "notice", notice: "cancelled" },
        })
      : state.systemMessage({
          kind: "error",
          content: end.info.message,
          data: {
            type: "error",
            code: end.info.code,
            retryable: end.info.retryable,
            request: state.input.request,
          },
        });
  try {
    const stored = await state.deps.repo.finishRun(state.input.runId, {
      status: end.status,
      error: end.status === "failed" ? `${end.info.code}: ${end.info.message}` : null,
      message,
      ...state.totals(),
    });
    return { ok: true, message: stored };
  } catch (cause) {
    return { ok: false, cause };
  }
}

/**
 * Runs one run to its end and reports it through `deps.emit`. Never rejects:
 * every outcome, including a failure to record the outcome, ends with a
 * terminal event.
 *
 * The caller must keep the returned promise alive until it settles (the
 * route hands it to `after()`): when the client disconnects, the platform
 * may end the function, and only work that is being waited for is sure to
 * finish.
 */
export async function executeRun(input: RunInput, deps: RunDeps): Promise<RunOutcome> {
  const state = new RunState(input, deps);
  const { emit, signal } = deps;
  const { runId } = input;
  let outcome: RunOutcome;

  // Stopping. The run is marked cancelled the moment the signal fires, not
  // once the agents have wound down: the project must be free for the next
  // message right away, however long a model call takes to notice the abort.
  // The write is part of this function's promise, so whoever waits for the
  // run also waits for it.
  let cancellation: Promise<StoredEnd> | null = null;
  const cancelNow = () => (cancellation ??= storeEnd(state, { status: "cancelled" }));
  const onAbort = () => {
    // The timeout is a failure, not a stop. And once the outcome is being
    // committed, the run completes instead.
    if (isTimeout(signal) || state.committing) return;
    void cancelNow();
  };
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();

  const report = (stored: StoredEnd) => {
    if (stored.ok) {
      if (stored.message) emit({ type: "message.created", message: stored.message });
    } else {
      // The run stays `running` until it counts as a zombie; the client still
      // has to be told that it is over.
      console.error(`[run] ${runId} could not be finalised: ${describeErrorForLog(stored.cause)}`);
    }
  };

  emit({ type: "run.started", runId });
  if (input.userMessage) emit({ type: "message.created", message: input.userMessage });

  try {
    const versionId = await runAgents(state);
    outcome = { status: "succeeded", versionId, ...state.usage };
    emit({ type: "run.completed", runId, ...(versionId ? { versionId } : {}) });
  } catch (error) {
    if (signal.aborted && !isTimeout(signal)) {
      report(await cancelNow());
      outcome = { status: "cancelled", ...state.usage };
      emit({ type: "run.cancelled", runId });
    } else {
      const info = toErrorInfo(error, signal);
      if (info.code === "internal") {
        console.error(`[run] ${runId} failed unexpectedly: ${describeErrorForLog(error)}`);
      }
      report(await storeEnd(state, { status: "failed", info }));
      outcome = { status: "failed", error: info, ...state.usage };
      emit({ type: "run.failed", runId, error: info });
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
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
      models: state.models,
    }),
  );
  return outcome;
}
