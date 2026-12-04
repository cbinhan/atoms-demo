import "server-only";

import { z } from "zod";

import { jsonError } from "@/lib/api-error";

/** Helpers shared by the route handlers. */

export const NOT_FOUND_MESSAGE = "这个项目不存在，或仅创建者可见。";
export const NO_IDENTITY_MESSAGE = "无法识别当前浏览器，请允许 Cookie 后刷新页面再试。";

const uuid = z.uuid();

export function isUuid(value: string): boolean {
  return uuid.safeParse(value).success;
}

/** The request body as JSON, or undefined if it is missing or malformed. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** Logs an unexpected error without connection strings, and answers 500. */
export function internalError(scope: string, error: unknown): Response {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "UnknownError";
  console.error(`[${scope}] ${text.slice(0, 500).replace(/postgres(?:ql)?:\/\/\S+/gi, "postgres://[redacted]")}`);
  return jsonError("internal", "服务器出错了，请稍后重试。");
}
