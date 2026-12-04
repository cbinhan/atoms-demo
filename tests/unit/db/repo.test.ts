import { describe, expect, it } from "vitest";

import { isUniqueViolation, toMessageDTO, toProjectDTO, toVersionDTO } from "@/lib/db/repo";

const at = new Date("2026-06-01T08:00:00.000Z");

describe("row → DTO", () => {
  it("project: dates become ISO strings and the owner is left out", () => {
    const dto = toProjectDTO({
      id: "p1",
      ownerId: "secret-owner",
      title: "记账本",
      icon: "💰",
      plan: { requirements: [{ id: "R1", text: "记账" }], files: [] },
      currentVersionId: "v1",
      slug: null,
      publishedVersionId: null,
      publishedAt: null,
      createdAt: at,
      updatedAt: at,
    });
    expect(dto).toEqual({
      id: "p1",
      title: "记账本",
      icon: "💰",
      plan: { requirements: [{ id: "R1", text: "记账" }], files: [] },
      currentVersionId: "v1",
      slug: null,
      publishedVersionId: null,
      publishedAt: null,
      createdAt: "2026-06-01T08:00:00.000Z",
      updatedAt: "2026-06-01T08:00:00.000Z",
    });
    expect(JSON.stringify(dto)).not.toContain("secret-owner");
  });

  it("project: keeps the publish date when there is one", () => {
    const dto = toProjectDTO({
      id: "p1",
      ownerId: "o",
      title: "",
      icon: null,
      plan: null,
      currentVersionId: null,
      slug: "app-abc123",
      publishedVersionId: "v1",
      publishedAt: at,
      createdAt: at,
      updatedAt: at,
    });
    expect(dto.publishedAt).toBe("2026-06-01T08:00:00.000Z");
  });

  it("message: keeps every field", () => {
    expect(
      toMessageDTO({
        id: "m1",
        projectId: "p1",
        runId: "r1",
        role: "agent",
        agent: "alex",
        kind: "code",
        content: "写好了",
        data: { type: "code", summary: "写好了", versionId: "v1", versionNumber: 1, issues: [] },
        steps: [{ id: "s1", kind: "check", label: "自检", status: "done" }],
        meta: { model: "m", durationMs: 12, tokensIn: 1, tokensOut: 2 },
        createdAt: at,
      }),
    ).toEqual({
      id: "m1",
      projectId: "p1",
      runId: "r1",
      role: "agent",
      agent: "alex",
      kind: "code",
      content: "写好了",
      data: { type: "code", summary: "写好了", versionId: "v1", versionNumber: 1, issues: [] },
      steps: [{ id: "s1", kind: "check", label: "自检", status: "done" }],
      meta: { model: "m", durationMs: 12, tokensIn: 1, tokensOut: 2 },
      createdAt: "2026-06-01T08:00:00.000Z",
    });
  });

  it("version: has no files", () => {
    const row = {
      id: "v1",
      projectId: "p1",
      number: 2,
      files: { "index.html": "<p>x</p>" },
      summary: "s",
      source: "generate" as const,
      issues: null,
      createdAt: at,
    };
    const dto = toVersionDTO(row);
    expect(dto).toEqual({
      id: "v1",
      projectId: "p1",
      number: 2,
      summary: "s",
      source: "generate",
      issues: null,
      createdAt: "2026-06-01T08:00:00.000Z",
    });
    expect(dto).not.toHaveProperty("files");
  });
});

describe("isUniqueViolation", () => {
  it("finds the code on the error itself (batch) or on its cause (single statement)", () => {
    expect(isUniqueViolation(Object.assign(new Error("dup"), { code: "23505" }))).toBe(true);
    const wrapped = new Error("Failed query", { cause: Object.assign(new Error("dup"), { code: "23505" }) });
    expect(isUniqueViolation(wrapped)).toBe(true);
  });

  it("is false for other errors and non-errors", () => {
    expect(isUniqueViolation(Object.assign(new Error("fk"), { code: "23503" }))).toBe(false);
    expect(isUniqueViolation(new Error("network"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("23505")).toBe(false);
  });

  it("does not loop on a cause cycle", () => {
    const a: { cause?: unknown } = {};
    a.cause = a;
    expect(isUniqueViolation(a)).toBe(false);
  });
});
