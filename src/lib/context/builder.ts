import { ALEX_SYSTEM_PROMPT } from "@/lib/agents/prompts/alex";
import { MIKE_SYSTEM_PROMPT } from "@/lib/agents/prompts/mike";
import type { ProjectPlan } from "@/lib/agents/schemas";
import { byteLength } from "@/lib/protocol/apply-changes";
import type { Issue } from "@/lib/runtime/bridge-messages";
import { ENTRY_FILE } from "@/lib/runtime/contract";
import { classifyRef, scanHtml } from "@/lib/runtime/html-scan";
import type { MessageDTO } from "@/lib/sse/events";
import { truncateChars } from "@/lib/text";

/**
 * The only place where model context is assembled (SPEC §5.4). The models
 * never get the chat history: only the plan, the files, a summary of the last
 * few turns and the task at hand. Pure functions.
 */

export type LlmPrompt = { system: string; prompt: string };
export type FileMap = Readonly<Record<string, string>>;

export const RECENT_TURNS = 3;
export const MAX_TURN_USER_CHARS = 500;
/** Budget for file bodies in Alex's context, in estimated tokens. */
export const FILE_BODY_TOKEN_BUDGET = 40_000;

/** Rough token estimate (SPEC §5.4). */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 3);

// ---------------------------------------------------------------------------
// Recent turns
// ---------------------------------------------------------------------------

export type RecentTurn = {
  /** The user's words, cut to `MAX_TURN_USER_CHARS`. */
  user: string;
  /** Alex's summary, or a note that the turn changed no code. */
  outcome: string;
};

const NO_CODE_CHANGE = "（Mike 直接回答，没有改动代码）";

/** The last restore, when the window of recent turns stops at it. */
export type RestoreNote = {
  /** The version that was restored; null on a card stored before this was recorded. */
  restoredFrom: number | null;
};

export type RecentHistory = {
  turns: RecentTurn[];
  /**
   * Set while fewer than `limit` turns follow the last restore: the window
   * would reach back past it, and the model has to know that what came
   * before was undone.
   */
  restore: RestoreNote | null;
};

/** A run that ended without its result: failed (error card) or stopped. */
const endedWithoutResult = (message: MessageDTO) =>
  message.kind === "error" ||
  message.data?.type === "error" ||
  (message.data?.type === "notice" && message.data.notice === "cancelled");

/**
 * Summarises the last `limit` turns (SPEC §5.4). A turn is one run: its user
 * message plus what the agents made of it. Left out: the current run (its
 * message is the task itself); runs that failed or were stopped, even after
 * Mike replied, so that attempts without a result neither take up the window
 * nor read like answers; and everything before the last restore, which the
 * restore undid. The window is not filled up from before a restore.
 */
export function recentHistory(
  messages: readonly MessageDTO[],
  currentRunId: string | null,
  limit: number = RECENT_TURNS,
): RecentHistory {
  let start = 0;
  let restore: RestoreNote | null = null;
  for (const [index, message] of messages.entries()) {
    const data = message.data;
    if (message.role !== "system" || data?.type !== "version" || data.source !== "restore") continue;
    start = index + 1;
    restore = { restoredFrom: data.restoredFrom ?? null };
  }

  const byRun = new Map<string, MessageDTO[]>();
  for (const message of messages.slice(start)) {
    if (!message.runId || message.runId === currentRunId) continue;
    const group = byRun.get(message.runId);
    if (group) group.push(message);
    else byRun.set(message.runId, [message]);
  }

  const turns: RecentTurn[] = [];
  for (const group of byRun.values()) {
    const user = group.find((message) => message.role === "user");
    const agentMessages = group.filter((message) => message.role === "agent");
    if (!user || agentMessages.length === 0 || group.some(endedWithoutResult)) continue;

    let outcome = NO_CODE_CHANGE;
    for (const message of agentMessages) {
      if (message.data?.type === "code" && message.data.summary) outcome = message.data.summary;
    }
    turns.push({ user: truncateChars(user.content, MAX_TURN_USER_CHARS, "…"), outcome });
  }
  return {
    turns: turns.slice(-limit),
    restore: turns.length < limit ? restore : null,
  };
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function section(title: string, body: string): string {
  return `## ${title}\n${body}`;
}

function formatPlan(plan: ProjectPlan | null): string {
  if (!plan || (plan.requirements.length === 0 && plan.files.length === 0)) {
    return "（还没有计划）";
  }
  const requirements = plan.requirements.map((item) => `- ${item.id} ${item.text}`);
  const files = plan.files.map((file) => `- ${file.path}${file.purpose ? `：${file.purpose}` : ""}`);
  return [
    "需求：",
    ...(requirements.length > 0 ? requirements : ["（无）"]),
    "文件职责：",
    ...(files.length > 0 ? files : ["（无）"]),
  ].join("\n");
}

const formatSize = (bytes: number) =>
  bytes < 1024 ? `${bytes}B` : `${(bytes / 1024).toFixed(1)}KB`;

/** Entry file first, then alphabetical: a stable order for prompts and tests. */
function sortedPaths(files: FileMap): string[] {
  return Object.keys(files).sort((a, b) => {
    if (a === ENTRY_FILE) return -1;
    if (b === ENTRY_FILE) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function formatManifest(files: FileMap): string {
  const paths = sortedPaths(files);
  if (paths.length === 0) return "（还没有文件）";
  return paths.map((path) => `- ${path}（${formatSize(byteLength(files[path]))}）`).join("\n");
}

/** Bodies use the same tags as Alex's output protocol (SPEC §7). */
function formatBodies(files: FileMap, paths: readonly string[]): string {
  return paths.map((path) => `<file path="${path}">\n${files[path]}\n</file>`).join("\n");
}

function formatTurns(turns: readonly RecentTurn[]): string {
  return turns
    .map((turn, index) => `${index + 1}. 用户：${turn.user}\n   结果：${turn.outcome}`)
    .join("\n");
}

export function formatRestoreNote(note: RestoreNote): string {
  const from = note.restoredFrom;
  return from === null
    ? "用户恢复过旧版本，之前的修改已撤销。"
    : `用户已恢复到 v${from}，v${from} 之后的修改已撤销。`;
}

/** The "最近的对话" section, or null when there is nothing to say. */
function historySection(turns: readonly RecentTurn[], restore: RestoreNote | null | undefined): string | null {
  const parts: string[] = [];
  if (restore) parts.push(formatRestoreNote(restore));
  if (turns.length > 0) parts.push(formatTurns(turns));
  return parts.length > 0 ? section("最近的对话", parts.join("\n")) : null;
}

export function formatIssue(issue: Issue): string {
  const location = issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ""} ` : "";
  return `- ${location}${issue.message}`;
}

// ---------------------------------------------------------------------------
// File selection
// ---------------------------------------------------------------------------

export type FileSelection = {
  /** Paths whose full text goes into the context, in prompt order. */
  included: string[];
  /** Paths that are only listed in the manifest. */
  omitted: string[];
};

/** Local files that the given HTML files load. */
function referencedFiles(files: FileMap, htmlPaths: readonly string[]): string[] {
  const found: string[] = [];
  for (const htmlPath of htmlPaths) {
    for (const tag of scanHtml(files[htmlPath])) {
      if (tag.closing) continue;
      for (const attribute of ["src", "href", "data"]) {
        const value = tag.attrs.get(attribute);
        if (value === undefined) continue;
        const target = classifyRef(value, files);
        if (target.kind === "local") found.push(target.path);
      }
    }
  }
  return found;
}

/**
 * Chooses which file bodies Alex sees (SPEC §5.4): all of them while they fit
 * the budget; otherwise the target files, then the entry file, then what
 * those reference, added in that order for as long as the budget lasts.
 */
export function selectFileBodies(
  files: FileMap,
  targetFiles: readonly string[] = [],
  budget: number = FILE_BODY_TOKEN_BUDGET,
): FileSelection {
  const all = sortedPaths(files);
  const total = all.reduce((sum, path) => sum + estimateTokens(files[path]), 0);
  if (total <= budget) return { included: all, omitted: [] };

  const has = (path: string) => Object.prototype.hasOwnProperty.call(files, path);
  const priority: string[] = [];
  const push = (path: string) => {
    if (has(path) && !priority.includes(path)) priority.push(path);
  };
  for (const path of targetFiles) push(path);
  push(ENTRY_FILE);
  const htmlPaths = priority.filter((path) => path.toLowerCase().endsWith(".html"));
  for (const path of referencedFiles(files, htmlPaths)) push(path);

  const included: string[] = [];
  let used = 0;
  for (const path of priority) {
    const cost = estimateTokens(files[path]);
    if (used + cost > budget) continue;
    used += cost;
    included.push(path);
  }
  return { included, omitted: all.filter((path) => !included.includes(path)) };
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

export type MikeContextInput = {
  plan: ProjectPlan | null;
  files: FileMap;
  /** Number of the current version, or null before the first one. */
  versionNumber: number | null;
  turns: readonly RecentTurn[];
  /** The last restore, if the turns stop at it (`recentHistory`). */
  restore?: RestoreNote | null;
  userMessage: string;
};

export function buildMikeContext(input: MikeContextInput): LlmPrompt {
  const status =
    input.versionNumber === null
      ? "项目还没有版本，这是第一次生成。"
      : `项目已有版本，当前是 v${input.versionNumber}。`;

  const sections = [
    section("项目状态", status),
    section("当前计划", formatPlan(input.plan)),
    section("文件清单", formatManifest(input.files)),
  ];
  const history = historySection(input.turns, input.restore);
  if (history) sections.push(history);
  sections.push(section("本轮用户消息", input.userMessage));

  return { system: MIKE_SYSTEM_PROMPT, prompt: sections.join("\n\n") };
}

export type AlexContextInput = {
  plan: ProjectPlan | null;
  files: FileMap;
  turns: readonly RecentTurn[];
  /** The last restore, if the turns stop at it (`recentHistory`). */
  restore?: RestoreNote | null;
  /** Mike's task for this turn. */
  brief: string;
  /** The user's own words for this turn. */
  userMessage: string;
  /** Files Mike expects to change; they come first when bodies must be cut. */
  targetFiles?: readonly string[];
};

export function buildAlexContext(input: AlexContextInput): LlmPrompt {
  const isNewProject = Object.keys(input.files).length === 0;
  const sections = [section("项目计划", formatPlan(input.plan))];

  if (!isNewProject) {
    const selection = selectFileBodies(input.files, input.targetFiles);
    sections.push(section("文件清单", formatManifest(input.files)));
    sections.push(
      section(
        selection.omitted.length > 0
          ? "部分文件全文（其余文件只在清单里列出，没有把握时不要改动它们）"
          : "现有文件全文",
        formatBodies(input.files, selection.included),
      ),
    );
  }
  const history = historySection(input.turns, input.restore);
  if (history) sections.push(history);

  const task = [`Mike 的安排：${input.brief}`, `用户原话：${input.userMessage}`];
  if (isNewProject) {
    task.push("这是一个新项目，请输出全部文件。");
  } else {
    const targets = (input.targetFiles ?? []).filter((path) =>
      Object.prototype.hasOwnProperty.call(input.files, path),
    );
    if (targets.length > 0) task.push(`可能要改的文件：${targets.join("、")}`);
    task.push(
      "请在现有文件的基础上修改：只输出需要改动的文件，每个文件给出完整内容；没有改动的文件不要输出，它们会原样保留；要删除文件用 <delete>。保留需求清单里已有的功能。",
    );
  }
  sections.push(section("本轮任务", task.join("\n")));

  return { system: ALEX_SYSTEM_PROMPT, prompt: sections.join("\n\n") };
}

export type RepairContextInput = {
  plan: ProjectPlan | null;
  /** The project as it is, including the files that have problems. */
  files: FileMap;
  issues: readonly Issue[];
  /**
   * Where the issues come from: Alex's self-check within a run (the default),
   * or the preview, for a fix run the user asked for (SPEC §8.6).
   */
  origin?: "check" | "runtime";
  /** Anything the user added to a fix request. */
  userMessage?: string;
};

const ISSUE_HEADINGS = {
  check: "需要修复的问题（自检发现）",
  runtime: "需要修复的问题（预览运行时报出的错误，或者用户要求修复的遗留问题）",
} as const;

/** Context for a repair: only the files with problems plus the entry file. */
export function buildRepairContext(input: RepairContextInput): LlmPrompt {
  const has = (path: string) => Object.prototype.hasOwnProperty.call(input.files, path);
  const wanted: string[] = [];
  for (const issue of input.issues) {
    if (issue.file && has(issue.file) && !wanted.includes(issue.file)) wanted.push(issue.file);
  }
  if (has(ENTRY_FILE) && !wanted.includes(ENTRY_FILE)) wanted.push(ENTRY_FILE);

  const bodies: string[] = [];
  let used = 0;
  for (const path of wanted) {
    const cost = estimateTokens(input.files[path]);
    if (used + cost > FILE_BODY_TOKEN_BUDGET) continue;
    used += cost;
    bodies.push(path);
  }

  const sections = [
    section("项目计划", formatPlan(input.plan)),
    section("文件清单", formatManifest(input.files)),
  ];
  if (bodies.length > 0) sections.push(section("相关文件全文", formatBodies(input.files, bodies)));
  sections.push(
    section(ISSUE_HEADINGS[input.origin ?? "check"], input.issues.map(formatIssue).join("\n")),
  );
  const task = [
    "修复上面列出的问题。只输出需要修改的文件，每个文件给出完整内容；缺少的文件要补上。最后用 <summary> 说明改了什么。",
  ];
  const note = input.userMessage?.trim();
  if (note) task.push(`用户补充：${note}`);
  sections.push(section("本轮任务", task.join("\n")));

  return { system: ALEX_SYSTEM_PROMPT, prompt: sections.join("\n\n") };
}
