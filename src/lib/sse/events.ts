import type { PlannedFile, ProjectPlan, RunRequest } from "@/lib/agents/schemas";
import type { Issue } from "@/lib/runtime/bridge-messages";

/**
 * Run events streamed over SSE (SPEC §6.2) and the DTOs they carry. Shared by
 * the server and the browser, so this module must stay free of server-only
 * imports. DTOs mirror the tables of SPEC §3 without internal columns
 * (`owner_id`, `ip_hash`), with dates as ISO strings.
 */

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export type MessageRole = "user" | "agent" | "system";
export type AgentName = "mike" | "alex";
export type MessageKind = "text" | "plan" | "code" | "version" | "error";
export type VersionSource = "generate" | "edit" | "fix" | "restore";

export type ActivityStepKind = "plan" | "write_file" | "delete_file" | "check" | "fix";
export type ActivityStepStatus = "running" | "done" | "error";

export type ActivityStep = {
  id: string;
  kind: ActivityStepKind;
  label: string;
  status: ActivityStepStatus;
  detail?: string;
};

export type MessageMeta = {
  model?: string;
  durationMs?: number;
  tokensIn?: number;
  tokensOut?: number;
};

export const RUN_ERROR_CODES = [
  "rate_limited",
  "budget_exceeded",
  "busy",
  "llm_error",
  "timeout",
  "validation_error",
  "not_found",
  "internal",
] as const;
export type RunErrorCode = (typeof RUN_ERROR_CODES)[number];

export type RunErrorInfo = { code: RunErrorCode; message: string; retryable: boolean };

/** `messages.data`; `type` tells the shapes apart. */
export type MessageData =
  /** Mike's plan card. */
  | {
      type: "plan";
      title: string;
      icon: string | null;
      requirements: string[];
      files: PlannedFile[];
      brief: string;
    }
  /** Alex's result. `issues` are what the self-check still reports. */
  | {
      type: "code";
      summary: string;
      versionId: string | null;
      versionNumber: number | null;
      issues: Issue[];
    }
  /**
   * Version card. `restoredFrom` is the number of the version a restore
   * copied; cards stored before it existed lack it.
   */
  | { type: "version"; versionId: string; number: number; source: VersionSource; restoredFrom?: number }
  /** Error card. `request` is what a retry sends again. */
  | { type: "error"; code: RunErrorCode; retryable: boolean; request: RunRequest | null }
  /** A short system note. */
  | { type: "notice"; notice: "cancelled" };

export type MessageDTO = {
  id: string;
  projectId: string;
  runId: string | null;
  role: MessageRole;
  agent: AgentName | null;
  kind: MessageKind;
  content: string;
  data: MessageData | null;
  steps: ActivityStep[] | null;
  meta: MessageMeta | null;
  createdAt: string;
};

/** A version without its files. */
export type VersionDTO = {
  id: string;
  projectId: string;
  number: number;
  summary: string;
  source: VersionSource;
  issues: Issue[] | null;
  createdAt: string;
};

export type ProjectDTO = {
  id: string;
  title: string;
  icon: string | null;
  plan: ProjectPlan | null;
  currentVersionId: string | null;
  slug: string | null;
  publishedVersionId: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** One row of "my projects". */
export type ProjectSummaryDTO = {
  id: string;
  title: string;
  icon: string | null;
  hasVersion: boolean;
  published: boolean;
  slug: string | null;
  updatedAt: string;
};

export type ActiveRunDTO = { id: string; startedAt: string };

/** `GET /api/projects/:id`: everything the workspace needs to render. */
export type WorkspaceDTO = {
  project: ProjectDTO;
  messages: MessageDTO[];
  /** The current version and its files, or null before the first one. */
  version: VersionDTO | null;
  files: Record<string, string> | null;
  /** Every version without files, newest first: the versions tab. */
  versions: VersionDTO[];
  /** A run that has not finished yet; no new run can start while it exists. */
  activeRun: ActiveRunDTO | null;
};

/** `GET /api/projects/:id/versions/:vid`. */
export type VersionFilesDTO = {
  version: VersionDTO;
  files: Record<string, string>;
  /** The plan the version was built to; null for one stored before plans were kept per version. */
  plan: ProjectPlan | null;
};

/** `POST /api/projects/:id/versions/:vid/restore`: the new version and its card. */
export type RestoreResultDTO = VersionFilesDTO & { project: ProjectDTO; message: MessageDTO };

/** `POST` and `DELETE /api/projects/:id/publish`: the project with its publish fields. */
export type PublishResultDTO = { project: ProjectDTO };

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export type RunEvent =
  | { type: "run.started"; runId: string }
  /** A message stored outside an agent turn: the user's, or a system card. */
  | { type: "message.created"; message: MessageDTO }
  | { type: "agent.started"; agent: AgentName; messageId: string }
  /** Explanatory text, never code. */
  | { type: "agent.delta"; messageId: string; text: string }
  /** A new step, or a replacement for the step with the same id. */
  | { type: "agent.step"; messageId: string; step: ActivityStep }
  /** The stored message, with steps, meta and data. */
  | { type: "agent.completed"; message: MessageDTO }
  | { type: "file.delta"; path: string; chunk: string }
  /** Authoritative content of the file. */
  | { type: "file.completed"; path: string; content: string }
  | { type: "file.deleted"; path: string }
  | { type: "version.created"; version: VersionDTO; files: Record<string, string> }
  | { type: "project.updated"; project: Partial<ProjectDTO> }
  | { type: "run.completed"; runId: string; versionId?: string }
  | { type: "run.failed"; runId: string; error: RunErrorInfo }
  | { type: "run.cancelled"; runId: string };

export type RunEventType = RunEvent["type"];

export const RUN_EVENT_TYPES: readonly RunEventType[] = [
  "run.started",
  "message.created",
  "agent.started",
  "agent.delta",
  "agent.step",
  "agent.completed",
  "file.delta",
  "file.completed",
  "file.deleted",
  "version.created",
  "project.updated",
  "run.completed",
  "run.failed",
  "run.cancelled",
];

/** Events after which a run sends nothing more. */
export function isTerminalEvent(event: RunEvent): boolean {
  return (
    event.type === "run.completed" || event.type === "run.failed" || event.type === "run.cancelled"
  );
}
