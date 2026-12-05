"use client";

import { createContext, useContext } from "react";
import { toast } from "sonner";

import { readApiError } from "@/lib/api-error";
import type { RestoreResultDTO, VersionFilesDTO } from "@/lib/sse/events";
import type { WorkspaceStore } from "@/stores/workspace-store";

/**
 * Viewing and restoring versions (SPEC §9). Failures are shown as toasts; the
 * workspace stays as it was.
 */

const NETWORK_ERROR = "网络出错了，请检查网络后重试。";

async function failureText(response: Response, fallback: string): Promise<string> {
  const error = await readApiError(response);
  return error?.message ?? `${fallback}（${response.status}），请稍后重试。`;
}

/** A version could not be read; `message` is written for users. */
export class VersionLoadError extends Error {}

export class VersionController {
  /** Versions never change once stored, so their files are fetched once. */
  private readonly cache = new Map<string, VersionFilesDTO>();
  /** Changes with every view request; an older request then gives up. */
  private generation = 0;

  constructor(
    private readonly store: WorkspaceStore,
    private readonly projectId: string,
  ) {}

  /**
   * A version with its files: the current one from the workspace, any other
   * from the cache or the server. Rejects with text to show the user.
   */
  loadFiles = async (versionId: string): Promise<VersionFilesDTO> => {
    const { version, files, project } = this.store.getState();
    // The current version's plan snapshot is the project's plan (SPEC §3).
    if (version?.id === versionId) return { version, files, plan: project.plan };
    const cached = this.cache.get(versionId);
    if (cached) return cached;

    let found: VersionFilesDTO;
    try {
      const response = await fetch(`/api/projects/${this.projectId}/versions/${versionId}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new VersionLoadError(await failureText(response, "读取版本失败"));
      found = (await response.json()) as VersionFilesDTO;
    } catch (error) {
      throw error instanceof VersionLoadError ? error : new VersionLoadError(NETWORK_ERROR);
    }
    this.cache.set(versionId, found);
    return found;
  };

  /** Shows a version read-only in the preview and the code tab. */
  view = async (versionId: string): Promise<void> => {
    const generation = ++this.generation;
    // On a narrow screen "查看" from a chat card has to bring the preview up.
    this.store.getState().setMobilePane("preview");
    const state = this.store.getState();
    if (state.version?.id === versionId) {
      state.exitViewing();
      if (state.tab === "versions") state.setTab("preview");
      return;
    }

    if (!this.cache.has(versionId)) state.setViewLoading(versionId);
    let found: VersionFilesDTO;
    try {
      found = await this.loadFiles(versionId);
    } catch (error) {
      if (generation === this.generation) {
        this.store.getState().setViewLoading(null);
        toast.error(error instanceof Error ? error.message : NETWORK_ERROR);
      }
      return;
    }
    if (generation !== this.generation) return;
    this.store.getState().viewVersion(found);
  };

  /** Back to the current version. */
  latest = (): void => {
    this.generation++;
    this.store.getState().exitViewing();
  };

  /** Copies a version into a new, current one. Only while nothing runs. */
  restore = async (versionId: string): Promise<void> => {
    const state = this.store.getState();
    if (state.phase !== "idle" || state.restoringId !== null) return;
    state.setRestoring(versionId);
    try {
      const response = await fetch(`/api/projects/${this.projectId}/versions/${versionId}/restore`, {
        method: "POST",
      });
      if (!response.ok) {
        toast.error(await failureText(response, "恢复失败"));
        this.store.getState().setRestoring(null);
        return;
      }
      const result = (await response.json()) as RestoreResultDTO;
      this.cache.set(result.version.id, { version: result.version, files: result.files, plan: result.plan });
      this.generation++;
      this.store.getState().versionRestored(result);
      toast.success(`已${result.version.summary}，当前为 v${result.version.number}`);
    } catch {
      this.store.getState().setRestoring(null);
      toast.error(NETWORK_ERROR);
    }
  };
}

export const VersionControllerContext = createContext<VersionController | null>(null);

/** `view`, `latest`, `restore` and `loadFiles` for the workspace this component is in. */
export function useVersions(): Pick<VersionController, "view" | "latest" | "restore" | "loadFiles"> {
  const controller = useContext(VersionControllerContext);
  if (!controller) throw new Error("useVersions must be used inside a workspace");
  return controller;
}
