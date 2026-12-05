"use client";

import { readApiError } from "@/lib/api-error";
import type { ProjectDTO, PublishResultDTO } from "@/lib/sse/events";

/** Publish requests (SPEC §6.1). Failures come back as text to show. */

export type PublishRequest = "publish" | "unpublish";

export type PublishRequestResult = { ok: true; project: ProjectDTO } | { ok: false; message: string };

const NETWORK_ERROR = "网络出错了，请检查网络后重试。";
const FAILED = { publish: "发布失败", unpublish: "下线失败" } as const;

/** `publish` publishes or updates the current version; `unpublish` takes it offline. */
export async function requestPublish(
  projectId: string,
  request: PublishRequest,
): Promise<PublishRequestResult> {
  try {
    const response = await fetch(`/api/projects/${projectId}/publish`, {
      method: request === "publish" ? "POST" : "DELETE",
    });
    if (!response.ok) {
      const error = await readApiError(response);
      return { ok: false, message: error?.message ?? `${FAILED[request]}（${response.status}），请稍后重试。` };
    }
    const body = (await response.json()) as PublishResultDTO;
    return { ok: true, project: body.project };
  } catch {
    return { ok: false, message: NETWORK_ERROR };
  }
}
