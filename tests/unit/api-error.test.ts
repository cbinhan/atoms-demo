import { describe, expect, it } from "vitest";

import { ERROR_STATUS, jsonError, readApiError } from "@/lib/api-error";
import { RUN_ERROR_CODES } from "@/lib/sse/events";

/** The one error format of the API (SPEC §10): `{ error: { code, message } }`. */

describe("jsonError", () => {
  it.each([
    ["validation_error", 400],
    ["not_found", 404],
    ["busy", 409],
    ["rate_limited", 429],
    ["budget_exceeded", 429],
    ["llm_error", 502],
    ["timeout", 504],
    ["internal", 500],
  ] as const)("%s answers %i in the common format", async (code, status) => {
    const response = jsonError(code, "说明");
    expect(response.status).toBe(status);
    expect(response.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.clone().json()).toEqual({ error: { code, message: "说明" } });
    expect(await readApiError(response)).toEqual({ code, message: "说明" });
  });

  it("covers every error code", () => {
    expect(Object.keys(ERROR_STATUS).sort()).toEqual([...RUN_ERROR_CODES].sort());
  });

  it("adds extra headers, but never lets them make the answer cacheable", async () => {
    const response = jsonError("rate_limited", "明天再来", {
      headers: { "Retry-After": "120", "Cache-Control": "max-age=600" },
    });
    expect(response.headers.get("Retry-After")).toBe("120");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("readApiError", () => {
  it("returns null for anything that is not this format", async () => {
    expect(await readApiError(new Response("<html>Bad Gateway</html>", { status: 502 }))).toBeNull();
    expect(await readApiError(new Response("", { status: 504 }))).toBeNull();
    expect(await readApiError(Response.json({ ok: true }))).toBeNull();
    expect(await readApiError(Response.json(null))).toBeNull();
    expect(await readApiError(Response.json({ error: "boom" }))).toBeNull();
    expect(await readApiError(Response.json({ error: { code: 1, message: "x" } }))).toBeNull();
  });
});
