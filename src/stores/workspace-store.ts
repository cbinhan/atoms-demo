"use client";

import { createContext, useContext } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";

import { fixRequestText } from "@/lib/agents/fix-request";
import type { RunRequest } from "@/lib/agents/schemas";
import { ENTRY_FILE } from "@/lib/runtime/contract";
import type {
  MessageDTO,
  ProjectDTO,
  RestoreResultDTO,
  RunErrorCode,
  RunEvent,
  VersionDTO,
  VersionFilesDTO,
  WorkspaceDTO,
} from "@/lib/sse/events";

/**
 * Client state of one workspace. Everything that changes it is a pure
 * function of the previous state, so the whole run lifecycle can be tested
 * without a browser.
 */

/** A message in the chat; `streaming` ones are still being produced. */
export type ChatMessage = MessageDTO & { streaming?: boolean };

/**
 * - `idle`: nothing is running; a message can be sent.
 * - `running`: this tab started a run and is reading its events.
 * - `settling`: this tab no longer follows a run, but the server may not have
 *   finished it yet (after a stop, a lost connection, or a reload). The
 *   workspace waits, then takes the server's state.
 */
export type RunPhase = "idle" | "running" | "settling";

/** Files written so far by the run in progress; shown in the code tab only. */
export type Draft = {
  files: Record<string, string>;
  /** Paths whose content is complete. A new chunk for one starts it over. */
  complete: Record<string, true>;
  deleted: string[];
  /** The file receiving chunks right now. */
  writingPath: string | null;
};

/** An error card that exists only in this tab, e.g. for a refused request. */
export type LocalNotice = {
  code: RunErrorCode;
  message: string;
  /** What "retry" sends; null when retrying cannot help. */
  request: RunRequest | null;
};

export type WorkspaceTab = "preview" | "code" | "versions";

/** On a narrow screen only one pane shows at a time (SPEC §1.2). */
export type MobilePane = "chat" | "preview";

export type WorkspaceState = {
  project: ProjectDTO;
  messages: ChatMessage[];
  /** The current version and its files; the preview shows exactly these. */
  version: VersionDTO | null;
  files: Record<string, string>;
  /** Every version, newest first, without files. */
  versions: VersionDTO[];
  /**
   * An older version shown read-only in the preview and the code tab instead
   * of the current one (SPEC §9); null shows the current version.
   */
  viewing: VersionFilesDTO | null;
  /** A version whose files are being fetched for viewing. */
  viewLoadingId: string | null;
  /** A version being restored; nothing else may change meanwhile. */
  restoringId: string | null;
  /** A version being exported as a zip; one export at a time. */
  exportingId: string | null;
  draft: Draft | null;
  phase: RunPhase;
  /** The user pressed stop and the run has not ended yet. */
  stopping: boolean;
  notice: LocalNotice | null;
  tab: WorkspaceTab;
  /** File shown in the code tab. */
  selectedPath: string | null;
  /** The code tab follows the file being written until the user picks one. */
  followWriting: boolean;
  /** The pane shown on a narrow screen; ignored on a wide one. */
  mobilePane: MobilePane;
  /** A new current version arrived while the narrow screen showed the chat. */
  previewUnseen: boolean;
};

export const LOCAL_USER_MESSAGE_ID = "local:user";

const EMPTY_DRAFT: Draft = { files: {}, complete: {}, deleted: [], writingPath: null };

const hasPath = (files: Record<string, string>, path: string | null): path is string =>
  path !== null && Object.prototype.hasOwnProperty.call(files, path);

function firstPath(files: Record<string, string>): string | null {
  if (hasPath(files, ENTRY_FILE)) return ENTRY_FILE;
  return Object.keys(files).sort()[0] ?? null;
}

/** Keeps the selected file if `files` has it, else falls back to the first. */
const keepSelection = (selected: string | null, files: Record<string, string>) =>
  hasPath(files, selected) ? selected : firstPath(files);

/** Puts a version into the newest-first list, once. */
function withVersion(versions: readonly VersionDTO[], version: VersionDTO): VersionDTO[] {
  return [version, ...versions.filter((known) => known.id !== version.id)].sort(
    (a, b) => b.number - a.number,
  );
}

export function initialState(workspace: WorkspaceDTO): WorkspaceState {
  const files = workspace.files ?? {};
  return {
    project: workspace.project,
    messages: workspace.messages,
    version: workspace.version,
    files,
    versions: workspace.versions,
    viewing: null,
    viewLoadingId: null,
    restoringId: null,
    exportingId: null,
    draft: null,
    phase: workspace.activeRun ? "settling" : "idle",
    stopping: false,
    notice: null,
    tab: "preview",
    selectedPath: firstPath(files),
    followWriting: true,
    mobilePane: "chat",
    previewUnseen: false,
  };
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

const withoutUnfinished = (messages: ChatMessage[]) => messages.filter((message) => !message.streaming);

function patchMessage(
  messages: ChatMessage[],
  id: string,
  patch: (message: ChatMessage) => ChatMessage,
): ChatMessage[] {
  return messages.map((message) => (message.id === id ? patch(message) : message));
}

/**
 * The user sent a message or asked for a fix: show the request at once and
 * start following the run. The work happens on the current version, so a
 * read-only view of an older one ends.
 */
export function beginRun(state: WorkspaceState, request: RunRequest, now: Date): WorkspaceState {
  const messages = withoutUnfinished(state.messages).filter(
    (message) => message.id !== LOCAL_USER_MESSAGE_ID,
  );
  messages.push({
    id: LOCAL_USER_MESSAGE_ID,
    projectId: state.project.id,
    runId: null,
    role: "user",
    agent: null,
    kind: "text",
    // The server stores the same text for a fix request.
    content:
      request.trigger === "message" ? request.message : fixRequestText(request.issues, request.message),
    data: null,
    steps: null,
    meta: null,
    createdAt: now.toISOString(),
  });
  return {
    ...exitViewing(state),
    messages,
    draft: null,
    phase: "running",
    stopping: false,
    notice: null,
    followWriting: true,
    // The run's progress shows in the chat, also when it was started from
    // the preview (the fix button).
    mobilePane: "chat",
  };
}

function endRun(state: WorkspaceState): WorkspaceState {
  return {
    ...state,
    messages: withoutUnfinished(state.messages),
    draft: null,
    phase: "idle",
    stopping: false,
  };
}

/** Applies one event of the run this tab is following. */
export function reduceRunEvent(state: WorkspaceState, event: RunEvent): WorkspaceState {
  switch (event.type) {
    case "run.started":
      return state;

    case "message.created": {
      const { message } = event;
      if (state.messages.some((existing) => existing.id === message.id)) return state;
      // The server's copy of the user's message replaces the local one.
      const kept =
        message.role === "user"
          ? state.messages.filter((existing) => existing.id !== LOCAL_USER_MESSAGE_ID)
          : state.messages;
      return { ...state, messages: [...kept, message] };
    }

    case "agent.started": {
      if (state.messages.some((message) => message.id === event.messageId)) return state;
      const placeholder: ChatMessage = {
        id: event.messageId,
        projectId: state.project.id,
        runId: null,
        role: "agent",
        agent: event.agent,
        kind: event.agent === "mike" ? "text" : "code",
        content: "",
        data: null,
        steps: [],
        meta: null,
        createdAt: new Date(0).toISOString(),
        streaming: true,
      };
      return { ...state, messages: [...state.messages, placeholder] };
    }

    case "agent.delta":
      return {
        ...state,
        messages: patchMessage(state.messages, event.messageId, (message) => ({
          ...message,
          content: message.content + event.text,
        })),
      };

    case "agent.step":
      return {
        ...state,
        messages: patchMessage(state.messages, event.messageId, (message) => {
          const steps = message.steps ?? [];
          const known = steps.some((step) => step.id === event.step.id);
          return {
            ...message,
            steps: known
              ? steps.map((step) => (step.id === event.step.id ? event.step : step))
              : [...steps, event.step],
          };
        }),
      };

    case "agent.completed": {
      const known = state.messages.some((message) => message.id === event.message.id);
      return {
        ...state,
        messages: known
          ? patchMessage(state.messages, event.message.id, () => event.message)
          : [...state.messages, event.message],
      };
    }

    case "file.delta": {
      const draft = state.draft ?? EMPTY_DRAFT;
      // A chunk for a file that was already complete means it is being
      // written again (the repair round): start from nothing.
      const before = draft.complete[event.path] ? "" : (draft.files[event.path] ?? "");
      const complete = { ...draft.complete };
      delete complete[event.path];
      return {
        ...state,
        draft: {
          files: { ...draft.files, [event.path]: before + event.chunk },
          complete,
          deleted: draft.deleted.filter((path) => path !== event.path),
          writingPath: event.path,
        },
        selectedPath: state.followWriting ? event.path : state.selectedPath,
      };
    }

    case "file.completed": {
      const draft = state.draft ?? EMPTY_DRAFT;
      return {
        ...state,
        draft: {
          files: { ...draft.files, [event.path]: event.content },
          complete: { ...draft.complete, [event.path]: true },
          deleted: draft.deleted.filter((path) => path !== event.path),
          writingPath: draft.writingPath === event.path ? null : draft.writingPath,
        },
        selectedPath: state.followWriting ? event.path : state.selectedPath,
      };
    }

    case "file.deleted": {
      const draft = state.draft ?? EMPTY_DRAFT;
      const files = { ...draft.files };
      delete files[event.path];
      const complete = { ...draft.complete };
      delete complete[event.path];
      return {
        ...state,
        draft: {
          files,
          complete,
          deleted: draft.deleted.includes(event.path) ? draft.deleted : [...draft.deleted, event.path],
          writingPath: draft.writingPath === event.path ? null : draft.writingPath,
        },
      };
    }

    case "version.created":
      // Version and files change together: the preview is keyed by the
      // version id and must never see one without the other.
      return {
        ...state,
        version: event.version,
        files: event.files,
        versions: withVersion(state.versions, event.version),
        draft: null,
        project: { ...state.project, currentVersionId: event.version.id },
        selectedPath: keepSelection(state.selectedPath, event.files),
        previewUnseen: state.mobilePane !== "preview",
      };

    case "project.updated":
      return { ...state, project: { ...state.project, ...event.project } };

    case "run.completed":
    case "run.failed":
    case "run.cancelled":
      return endRun(state);

    default:
      // An event type this build does not know: ignore it.
      return state;
  }
}

export function reduceRunEvents(state: WorkspaceState, events: readonly RunEvent[]): WorkspaceState {
  return events.reduce(reduceRunEvent, state);
}

/**
 * The stream ended without a final event: the user stopped it or the
 * connection broke. What was unfinished is dropped, and the workspace waits
 * for the server to finish the run.
 */
export function streamEnded(state: WorkspaceState): WorkspaceState {
  return { ...endRun(state), phase: "settling", stopping: state.stopping };
}

/** The request was refused before a run existed. */
export function requestFailed(state: WorkspaceState, notice: LocalNotice): WorkspaceState {
  return { ...endRun(state), notice, phase: notice.code === "busy" ? "settling" : "idle" };
}

/** Replaces what the server knows better; keeps what only this tab knows. */
export function applySnapshot(state: WorkspaceState, workspace: WorkspaceDTO): WorkspaceState {
  const files = workspace.files ?? {};
  // A view stays open while its version is still an older one.
  const viewing =
    state.viewing &&
    state.viewing.version.id !== workspace.version?.id &&
    workspace.versions.some((version) => version.id === state.viewing?.version.id)
      ? state.viewing
      : null;
  return {
    ...state,
    project: workspace.project,
    messages: workspace.messages,
    version: workspace.version,
    files,
    versions: workspace.versions,
    viewing,
    draft: null,
    phase: workspace.activeRun ? "settling" : "idle",
    stopping: workspace.activeRun ? state.stopping : false,
    selectedPath: keepSelection(state.selectedPath, viewing?.files ?? files),
  };
}

// ---------------------------------------------------------------------------
// Versions (SPEC §9)
// ---------------------------------------------------------------------------

/**
 * Shows a version read-only in the preview and the code tab. Viewing the
 * current version is the same as going back to it.
 */
export function viewVersion(state: WorkspaceState, view: VersionFilesDTO): WorkspaceState {
  if (view.version.id === state.version?.id) return exitViewing(state);
  return {
    ...state,
    viewing: view,
    viewLoadingId: null,
    tab: state.tab === "versions" ? "preview" : state.tab,
    selectedPath: keepSelection(state.selectedPath, view.files),
  };
}

/** Back to the current version. */
export function exitViewing(state: WorkspaceState): WorkspaceState {
  if (state.viewing === null && state.viewLoadingId === null) return state;
  return {
    ...state,
    viewing: null,
    viewLoadingId: null,
    selectedPath: keepSelection(state.selectedPath, state.files),
  };
}

/** The restored copy is the new current version, announced by its card. */
export function versionRestored(state: WorkspaceState, result: RestoreResultDTO): WorkspaceState {
  const known = state.messages.some((message) => message.id === result.message.id);
  return {
    ...state,
    project: result.project,
    version: result.version,
    files: result.files,
    versions: withVersion(state.versions, result.version),
    messages: known ? state.messages : [...state.messages, result.message],
    viewing: null,
    viewLoadingId: null,
    restoringId: null,
    selectedPath: keepSelection(state.selectedPath, result.files),
    previewUnseen: state.mobilePane !== "preview",
  };
}

/** Switches the pane of a narrow screen; showing the preview marks it seen. */
export function setMobilePane(state: WorkspaceState, pane: MobilePane): WorkspaceState {
  return { ...state, mobilePane: pane, previewUnseen: pane === "preview" ? false : state.previewUnseen };
}

// ---------------------------------------------------------------------------
// Publishing (SPEC §9)
// ---------------------------------------------------------------------------

export type PublishFields = Pick<ProjectDTO, "slug" | "publishedVersionId" | "publishedAt">;

/**
 * Takes the publish fields from the server's answer and nothing else: a run
 * may be committing a new current version meanwhile, which its own events
 * report.
 */
export function publishChanged(state: WorkspaceState, project: PublishFields): WorkspaceState {
  return {
    ...state,
    project: {
      ...state.project,
      slug: project.slug,
      publishedVersionId: project.publishedVersionId,
      publishedAt: project.publishedAt,
    },
  };
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

/** The files on show: the viewed version's, or the current ones. */
export const shownFiles = (state: Pick<WorkspaceState, "files" | "viewing">) =>
  state.viewing?.files ?? state.files;

/** A run's draft is only shown over the current version. */
export const shownDraft = (state: Pick<WorkspaceState, "draft" | "viewing">) =>
  state.viewing ? null : state.draft;

/** The version on show; null before the first one. */
export const shownVersion = (state: Pick<WorkspaceState, "version" | "viewing">) =>
  state.viewing?.version ?? state.version;

/** Paths for the code tab: the current version overlaid with the draft. */
export function visiblePaths(state: Pick<WorkspaceState, "files" | "draft">): string[] {
  const paths = new Set(Object.keys(state.files));
  if (state.draft) {
    for (const path of Object.keys(state.draft.files)) paths.add(path);
    for (const path of state.draft.deleted) paths.delete(path);
  }
  return [...paths].sort((a, b) => {
    if (a === ENTRY_FILE) return -1;
    if (b === ENTRY_FILE) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

export function fileContent(state: Pick<WorkspaceState, "files" | "draft">, path: string): string {
  return state.draft?.files[path] ?? state.files[path] ?? "";
}

const AGENT_NAMES = { mike: "Mike", alex: "Alex" } as const;

/** What is happening right now, e.g. "Alex 正在写入 js/app.js…". */
export function progressText(state: Pick<WorkspaceState, "messages" | "phase" | "stopping">): string | null {
  if (state.stopping) return "正在停止…";
  if (state.phase === "settling") return "正在等待上一次生成结束…";
  if (state.phase !== "running") return null;

  const active = state.messages.findLast((message) => message.streaming);
  if (!active?.agent) return "正在准备…";
  const name = AGENT_NAMES[active.agent];
  const step = active.steps?.findLast((item) => item.status === "running");
  return step ? `${name} 正在${step.label}…` : `${name} 正在工作…`;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export type WorkspaceActions = {
  beginRun: (request: RunRequest) => void;
  applyEvents: (events: readonly RunEvent[]) => void;
  streamEnded: () => void;
  requestFailed: (notice: LocalNotice) => void;
  applySnapshot: (workspace: WorkspaceDTO) => void;
  setStopping: () => void;
  setNotice: (notice: LocalNotice | null) => void;
  setTab: (tab: WorkspaceTab) => void;
  selectFile: (path: string) => void;
  setViewLoading: (versionId: string | null) => void;
  viewVersion: (view: VersionFilesDTO) => void;
  exitViewing: () => void;
  setRestoring: (versionId: string | null) => void;
  versionRestored: (result: RestoreResultDTO) => void;
  publishChanged: (project: PublishFields) => void;
  setExporting: (versionId: string | null) => void;
  setMobilePane: (pane: MobilePane) => void;
};

export type WorkspaceStore = StoreApi<WorkspaceState & WorkspaceActions>;

export function createWorkspaceStore(workspace: WorkspaceDTO): WorkspaceStore {
  return createStore<WorkspaceState & WorkspaceActions>()((set) => ({
    ...initialState(workspace),
    beginRun: (request) => set((state) => beginRun(state, request, new Date())),
    applyEvents: (events) => set((state) => reduceRunEvents(state, events)),
    streamEnded: () => set((state) => streamEnded(state)),
    requestFailed: (notice) => set((state) => requestFailed(state, notice)),
    applySnapshot: (workspace) => set((state) => applySnapshot(state, workspace)),
    setStopping: () => set({ stopping: true }),
    setNotice: (notice) => set({ notice }),
    setTab: (tab) => set({ tab }),
    // Picking a file by hand stops the code tab from jumping to others.
    selectFile: (path) => set({ selectedPath: path, followWriting: false }),
    setViewLoading: (versionId) => set({ viewLoadingId: versionId }),
    viewVersion: (view) => set((state) => viewVersion(state, view)),
    exitViewing: () => set((state) => exitViewing(state)),
    setRestoring: (versionId) => set({ restoringId: versionId }),
    versionRestored: (result) => set((state) => versionRestored(state, result)),
    publishChanged: (project) => set((state) => publishChanged(state, project)),
    setExporting: (versionId) => set({ exportingId: versionId }),
    setMobilePane: (pane) => set((state) => setMobilePane(state, pane)),
  }));
}

export const WorkspaceStoreContext = createContext<WorkspaceStore | null>(null);

export function useWorkspaceStore(): WorkspaceStore {
  const store = useContext(WorkspaceStoreContext);
  if (!store) throw new Error("useWorkspace must be used inside a workspace");
  return store;
}

/** Subscribes to a slice of the workspace state. */
export function useWorkspace<T>(selector: (state: WorkspaceState & WorkspaceActions) => T): T {
  return useStore(useWorkspaceStore(), selector);
}
