import type { RunErrorCode } from "@/lib/sse/events";

/**
 * The one error format of the API (SPEC §10): `{ error: { code, message } }`.
 * `message` is written for users and shown as it is.
 */

export type ApiErrorBody = { error: { code: RunErrorCode; message: string } };

export const ERROR_STATUS: Record<RunErrorCode, number> = {
  validation_error: 400,
  not_found: 404,
  busy: 409,
  rate_limited: 429,
  budget_exceeded: 429,
  llm_error: 502,
  timeout: 504,
  internal: 500,
};

export function jsonError(
  code: RunErrorCode,
  message: string,
  options: { headers?: Record<string, string> } = {},
): Response {
  const body: ApiErrorBody = { error: { code, message } };
  return Response.json(body, {
    status: ERROR_STATUS[code],
    headers: { ...options.headers, "Cache-Control": "no-store" },
  });
}

/** Reads an error response of this API; null if the body is something else. */
export async function readApiError(response: Response): Promise<ApiErrorBody["error"] | null> {
  try {
    const body: unknown = await response.json();
    const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
    if (error && typeof error.code === "string" && typeof error.message === "string") {
      return { code: error.code as RunErrorCode, message: error.message };
    }
  } catch {
    // Not JSON: an error page from a proxy, or an empty body.
  }
  return null;
}
