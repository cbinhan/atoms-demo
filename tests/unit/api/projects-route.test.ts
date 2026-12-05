import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RATE_LIMITED_TEXT, type QuotaDTO } from "@/lib/ratelimit";

import { FakeRepo } from "../../helpers/fake-repo";

/** Creating a project and reading the quota, with an in-memory repo. */

const env = vi.hoisted(() => ({
  repo: null as unknown,
  ownerId: "owner-1" as string | null,
  limits: { RATE_LIMIT_RUNS_PER_DAY: 2, RATE_LIMIT_RUNS_PER_IP_PER_DAY: 60, GLOBAL_DAILY_TOKEN_BUDGET: 3_000_000 },
}));

vi.mock("@/lib/db/repo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/repo")>()),
  getRepo: () => env.repo,
}));
vi.mock("@/lib/identity", () => ({ getOwnerId: async () => env.ownerId, getIpHash: () => "ip-hash" }));
vi.mock("@/lib/env", () => ({ getEnv: () => env.limits }));

const projects = await import("@/app/api/projects/route");
const quota = await import("@/app/api/quota/route");

let repo: FakeRepo;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  repo = new FakeRepo();
  env.repo = repo;
  env.ownerId = "owner-1";
  env.limits = { RATE_LIMIT_RUNS_PER_DAY: 2, RATE_LIMIT_RUNS_PER_IP_PER_DAY: 60, GLOBAL_DAILY_TOKEN_BUDGET: 3_000_000 };
  logged = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

const create = (prompt: string) =>
  projects.POST(
    new Request("http://localhost/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
    }),
  );

const readQuota = async () => {
  const response = await quota.GET(new Request("http://localhost/api/quota"));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return (await response.json()) as QuotaDTO;
};

const seedToday = (count: number) => {
  for (let i = 0; i < count; i++) {
    repo.seedRun({ id: `r${i}`, projectId: "p", ipHash: "ip-hash", startedAt: new Date(Date.now() - 1000 - i) });
  }
};

describe("POST /api/projects", () => {
  it("creates a project without using a run", async () => {
    const response = await create("做一个番茄钟");
    expect(response.status).toBe(201);
    expect(repo.projects.size).toBe(1);
    expect(repo.runs.size).toBe(0);
  });

  it("refuses with 429 once no run is left today, and creates nothing", async () => {
    seedToday(2);
    const response = await create("做一个番茄钟");
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toMatch(/^\d+$/);
    expect(await response.json()).toEqual({ error: { code: "rate_limited", message: RATE_LIMITED_TEXT } });
    expect(repo.projects.size).toBe(0);
  });

  it("validates before it counts", async () => {
    seedToday(2);
    expect((await create("")).status).toBe(400);
  });
});

describe("GET /api/quota", () => {
  it("reports what is left today and when it resets", async () => {
    seedToday(1);
    const body = await readQuota();
    expect(body).toMatchObject({ remaining: 1, blocked: null });
    expect(new Date(body.resetsAt).getUTCHours()).toBe(0);
    expect(Date.parse(body.resetsAt)).toBeGreaterThan(Date.now());
  });

  it("reports 0 and the reason once used up", async () => {
    seedToday(2);
    expect(await readQuota()).toMatchObject({ remaining: 0, blocked: "rate_limited" });
  });

  it("a browser without an id still sees its IP's limit", async () => {
    env.ownerId = null;
    env.limits.RATE_LIMIT_RUNS_PER_DAY = 30;
    env.limits.RATE_LIMIT_RUNS_PER_IP_PER_DAY = 5;
    seedToday(2);
    expect(await readQuota()).toMatchObject({ remaining: 3, blocked: null });
  });
});
