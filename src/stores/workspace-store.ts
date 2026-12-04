"use client";

import { createContext, useContext } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { RunRequest } from "@/lib/agents/schemas";
import { ENTRY_FILE } from "@/lib/runtime/contract";
import type {
  MessageDTO,
  ProjectDTO,
  RunErrorCode,
  RunEvent,
  VersionDTO,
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

export type WorkspaceTab = "preview" | "code";

export type WorkspaceState = {
  project: ProjectDTO;
  messages: ChatMessage[];
  /** The current version and its files; the preview shows exactly these. */
  version: VersionDTO | null;
  files: Record<string, string>;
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
};

export const LOCAL_USER_MESSAGE_ID = "local:user";

const EMPTY_DRAFT: Draft = { files: {}, complete: {}, deleted: [], writingPath: null };

function firstPath(files: Record<string, string>): string | null {
  if (Object.prototype.hasOwnProperty.call(files, ENTRY_FILE)) return ENTRY_FILE;
  return Object.keys(files).sort()[0] ?? null;
}

export function initialState(workspace: WorkspaceDTO): WorkspaceState {
  const files = workspace.files ?? {};
  return {
    project: workspace.project,
    messages: workspace.messages,
    version: workspace.version,
    files,
    draft: null,
    phase: workspace.activeRun ? "settling" : "idle",
    stopping: false,
    notice: null,
    tab: "preview",
    selectedPath: firstPath(files),
    followWriting: true,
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

/** The user sent a message: show it at once and start following the run. */
export function beginRun(state: WorkspaceState, request: RunRequest, now: Date): WorkspaceState {
  const messages = withoutUnfinished(state.messages).filter(
    (message) => message.id !== LOCAL_USER_MESSAGE_ID,
  );
  if (request.trigger === "message") {
    messages.push({
      id: LOCAL_USER_MESSAGE_ID,
      projectId: state.project.id,
      runId: null,
      role: "user",
      agent: null,
      kind: "text",
      content: request.message,
      data: null,
      steps: null,
      meta: null,
      createdAt: now.toISOString(),
    });
  }
  return {
    ...state,
    messages,
    draft: null,
    phase: "running",
    stopping: false,
    notice: null,
    followWriting: true,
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

    case "version.created": {
      // Version and files change together: the preview is keyed by the
      // version id and must never see one without the other.
      const selected =
        state.selectedPath !== null &&
        Object.prototype.hasOwnProperty.call(event.files, state.selectedPath)
          ? state.selectedPath
          : firstPath(event.files);
      return {
        ...state,
        version: event.version,
        files: event.files,
        draft: null,
        project: { ...state.project, currentVersionId: event.version.id },
        selectedPath: selected,
      };
    }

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
  const selected =
    state.selectedPath !== null && Object.prototype.hasOwnProperty.call(files, state.selectedPath)
      ? state.selectedPath
      : firstPath(files);
  return {
    ...state,
    project: workspace.project,
    messages: workspace.messages,
    version: workspace.version,
    files,
    draft: null,
    phase: workspace.activeRun ? "settling" : "idle",
    stopping: workspace.activeRun ? state.stopping : false,
    selectedPath: selected,
  };
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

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
