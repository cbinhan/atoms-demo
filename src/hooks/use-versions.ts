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

export class VersionController {
  /** Versions never change once stored, so their files are fetched once. */
  private readonly cache = new Map<string, VersionFilesDTO>();
  /** Changes with every view request; an older request then gives up. */
  private generation = 0;

  constructor(
    private readonly store: WorkspaceStore,
    private readonly projectId: string,
  ) {}

  /** Shows a version read-only in the preview and the code tab. */
  view = async (versionId: string): Promise<void> => {
    const generation = ++this.generation;
    const state = this.store.getState();
    if (state.version?.id === versionId) {
      state.exitViewing();
      if (state.tab === "versions") state.setTab("preview");
      return;
    }

    let found = this.cache.get(versionId);
    if (!found) {
      state.setViewLoading(versionId);
      try {
        const response = await fetch(`/api/projects/${this.projectId}/versions/${versionId}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          const text = await failureText(response, "读取版本失败");
          if (generation === this.generation) {
            this.store.getState().setViewLoading(null);
            toast.error(text);
          }
          return;
        }
        found = (await response.json()) as VersionFilesDTO;
        this.cache.set(versionId, found);
      } catch {
        if (generation === this.generation) {
          this.store.getState().setViewLoading(null);
          toast.error(NETWORK_ERROR);
        }
        return;
      }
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
      this.cache.set(result.version.id, { version: result.version, files: result.files });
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

/** `view`, `latest` and `restore` for the workspace this component is in. */
export function useVersions(): Pick<VersionController, "view" | "latest" | "restore"> {
  const controller = useContext(VersionControllerContext);
  if (!controller) throw new Error("useVersions must be used inside a workspace");
  return controller;
}
