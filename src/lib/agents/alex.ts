import type { AgentTurn } from "@/lib/agents/turn";
import type { LlmPrompt } from "@/lib/context/builder";
import { ZERO_USAGE, type Llm, type LlmPurpose, type LlmUsage } from "@/lib/llm/types";
import {
  ApplyChangesError,
  applyChanges,
  normalizePath,
  type FileChange,
  type FileMap,
} from "@/lib/protocol/apply-changes";
import { FileStreamParser, type ParserEvent } from "@/lib/protocol/file-stream-parser";
import type { Issue } from "@/lib/runtime/bridge-messages";
import { staticCheck } from "@/lib/runtime/static-check";
import type { RunEvent } from "@/lib/sse/events";

/**
 * Alex's side of a turn (SPEC §5.1, §7): one streamed model call is turned
 * into file changes, steps and events, and the result is checked.
 */

export type AlexRound = {
  /** Changes with valid paths, in the order they were written. */
  changes: FileChange[];
  /** Problems with the output itself: invalid paths, a cut-off reply. */
  issues: Issue[];
  /** Files written to the end in this round. */
  completed: Set<string>;
  /** Files whose content was cut off in this round. */
  truncated: Set<string>;
  summary: string | null;
};

export type AlexRoundInput = {
  purpose: Extract<LlmPurpose, "write" | "repair">;
  context: LlmPrompt;
  userMessage: string;
};

export type AlexRoundDeps = {
  llm: Llm;
  turn: AgentTurn;
  emit: (event: RunEvent) => void;
  signal: AbortSignal;
};

const MAX_LABEL_PATH_CHARS = 60;

type PathResult = { ok: true; path: string } | { ok: false; issues: Issue[] };

function checkPath(raw: string): PathResult {
  try {
    return { ok: true, path: normalizePath(raw) };
  } catch (error) {
    if (error instanceof ApplyChangesError) return { ok: false, issues: error.issues };
    throw error;
  }
}

/** Streams one reply from Alex and reports it as it arrives. */
export async function runAlexRound(input: AlexRoundInput, deps: AlexRoundDeps): Promise<AlexRound> {
  const { llm, turn, emit, signal } = deps;
  const round: AlexRound = {
    changes: [],
    issues: [],
    completed: new Set(),
    truncated: new Set(),
    summary: null,
  };

  const parser = new FileStreamParser();
  /** The file being written; `path` is null while an invalid path is skipped. */
  let current: { path: string | null; step: ReturnType<AgentTurn["step"]> } | null = null;

  const handle = (events: ParserEvent[]) => {
    for (const event of events) {
      switch (event.type) {
        case "text":
          turn.say(event.text);
          break;

        case "file_start": {
          const checked = checkPath(event.path);
          if (checked.ok) {
            current = { path: checked.path, step: turn.step("write_file", `写入 ${checked.path}`) };
          } else {
            const step = turn.step("write_file", `写入 ${event.path.slice(0, MAX_LABEL_PATH_CHARS)}`);
            turn.finish(step, "error", "路径不合法，已忽略");
            round.issues.push(...checked.issues);
            current = { path: null, step };
          }
          break;
        }

        case "file_chunk":
          if (current?.path) emit({ type: "file.delta", path: current.path, chunk: event.chunk });
          break;

        case "file_end": {
          const file = current;
          current = null;
          if (!file?.path) break;
          const { path } = file;
          round.changes.push({ type: "write", path, content: event.content });
          emit({ type: "file.completed", path, content: event.content });
          if (event.truncated) {
            round.truncated.add(path);
            round.completed.delete(path);
            turn.finish(file.step, "error", "输出被截断");
          } else {
            round.completed.add(path);
            round.truncated.delete(path);
            turn.finish(file.step, "done");
          }
          break;
        }

        case "delete": {
          const checked = checkPath(event.path);
          if (!checked.ok) break; // nothing to delete
          round.changes.push({ type: "delete", path: checked.path });
          turn.finish(turn.step("delete_file", `删除 ${checked.path}`), "done");
          emit({ type: "file.deleted", path: checked.path });
          break;
        }

        case "summary":
          round.summary ??= event.text;
          turn.say(event.text);
          break;
      }
    }
  };

  let usage: LlmUsage = ZERO_USAGE;
  let model: string | null = null;
  let hitLengthCap = false;

  turn.beginCall(input.context.system.length + input.context.prompt.length);
  const stream = llm.streamText({
    agent: "alex",
    purpose: input.purpose,
    system: input.context.system,
    prompt: input.context.prompt,
    userMessage: input.userMessage,
    signal,
  });
  try {
    for await (const part of stream) {
      if (part.type === "text") {
        turn.addOutputChars(part.text.length);
        handle(parser.push(part.text));
      } else {
        usage = part.usage;
        model = part.model;
        hitLengthCap = part.finishReason === "length";
      }
    }
  } finally {
    // The reported usage replaces the estimate. Without it (the stream broke
    // off) the estimate stays and counts towards the run.
    if (model) turn.addUsage(usage, model);
  }
  signal.throwIfAborted();
  handle(parser.end());

  // A reply cut off outside any file leaves no trace in the parser. Without a
  // closing summary, something may be missing.
  if (hitLengthCap && round.truncated.size === 0 && round.summary === null) {
    round.issues.push({
      kind: "truncated",
      message: "输出达到长度上限，可能有文件没有写完或没有写出来",
    });
  }
  return round;
}

/** Merges without checking the contract's limits; paths are already valid. */
function mergeLenient(base: FileMap, changes: readonly FileChange[]): FileMap {
  const next: FileMap = { ...base };
  for (const change of changes) {
    if (change.type === "delete") delete next[change.path];
    else next[change.path] = change.content.replace(/\r\n?/g, "\n");
  }
  return next;
}

export type Evaluation = {
  /** The project with the changes applied. */
  files: FileMap;
  /** Everything that is wrong with it. */
  errors: Issue[];
  /** The contract's file limits are exceeded: this cannot become a version. */
  overLimit: boolean;
};

export function truncatedIssue(path: string): Issue {
  return { kind: "truncated", message: `${path} 没有写完（输出被截断）`, file: path };
}

/**
 * Applies the changes to `base` and checks the result (SPEC §8.5).
 * `outputIssues` are problems already known from producing the changes.
 */
export function evaluate(
  base: FileMap,
  changes: readonly FileChange[],
  outputIssues: readonly Issue[],
): Evaluation {
  let files: FileMap;
  let limitIssues: Issue[] = [];
  try {
    files = applyChanges(base, changes);
  } catch (error) {
    if (!(error instanceof ApplyChangesError)) throw error;
    limitIssues = error.issues;
    files = mergeLenient(base, changes);
  }
  const check = staticCheck(files);
  return {
    files,
    errors: [...outputIssues, ...limitIssues, ...check.errors],
    overLimit: limitIssues.length > 0,
  };
}
