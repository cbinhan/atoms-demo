import type { ProjectPlan } from "@/lib/agents/schemas";
import type {
  CommitVersionInput,
  CommitVersionResult,
  FinalRunStatus,
  FinishRunInput,
  NewMessage,
  ProjectPatch,
  PublishedApp,
  QuotaUsageInput,
  Repo,
  RunTrigger,
  StartRunInput,
  StartRunResult,
  VersionWithFiles,
} from "@/lib/db/repo";
import { ZOMBIE_RUN_TEXT } from "@/lib/db/repo";
import { chargedRuns, checkQuota, isRefundableRun, type QuotaUsage } from "@/lib/ratelimit";
import type {
  ActiveRunDTO,
  MessageDTO,
  ProjectDTO,
  ProjectSummaryDTO,
  VersionDTO,
} from "@/lib/sse/events";

/**
 * In-memory `Repo` with the same rules as the real one: one running run per
 * project, a run only starts within its quota, zombies are failed with an
 * error card, final statuses only replace `running`, a commit is all or
 * nothing, slugs are unique.
 */

export type FakeRun = {
  id: string;
  projectId: string;
  ownerId: string;
  ipHash: string;
  trigger: RunTrigger;
  status: "running" | FinalRunStatus;
  error: string | null;
  tokensIn: number;
  tokensOut: number;
  versionId: string | null;
  startedAt: Date;
  finishedAt: Date | null;
};

type RepoMethod = keyof Repo;

const ZOMBIE_AFTER_MS = 6 * 60 * 1000;

const toDTO = (message: NewMessage): MessageDTO => ({
  ...message,
  createdAt: message.createdAt.toISOString(),
});

export class FakeRepo implements Repo {
  readonly projects = new Map<string, ProjectDTO & { ownerId: string }>();
  readonly messages: MessageDTO[] = [];
  readonly versions = new Map<string, VersionWithFiles>();
  readonly runs = new Map<string, FakeRun>();
  /** Names of the methods called, in order. */
  readonly calls: RepoMethod[] = [];

  private readonly failures = new Map<RepoMethod, Error>();
  private clock = Date.parse("2026-01-01T00:00:00.000Z");

  /** Makes every later call of `method` reject. */
  failOn(method: RepoMethod, error: Error = new Error(`fake ${method} failure`)): void {
    this.failures.set(method, error);
  }

  private enter(method: RepoMethod): void {
    this.calls.push(method);
    const failure = this.failures.get(method);
    if (failure) throw failure;
  }

  private touch(project: ProjectDTO): void {
    this.clock += 1000;
    project.updatedAt = new Date(this.clock).toISOString();
  }

  private project(projectId: string): ProjectDTO & { ownerId: string } {
    const project = this.projects.get(projectId);
    if (!project) throw new Error("project not found");
    return project;
  }

  /** Adds a project directly, optionally with a current version. */
  seedProject(options: { id?: string; ownerId?: string; title?: string } = {}): ProjectDTO {
    const now = new Date(this.clock).toISOString();
    const project = {
      id: options.id ?? "project-1",
      ownerId: options.ownerId ?? "owner-1",
      title: options.title ?? "临时标题",
      icon: null,
      plan: null,
      currentVersionId: null,
      slug: null,
      publishedVersionId: null,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.projects.set(project.id, project);
    return { ...this.strip(project) };
  }

  /**
   * Adds a version directly and makes it current. With `plan`, that is its
   * snapshot and the project's plan; without, it is like a version stored
   * before plans were kept per version, and the project's plan is left alone.
   */
  seedVersion(
    projectId: string,
    files: Record<string, string>,
    number = 1,
    id?: string,
    plan: ProjectPlan | null = null,
  ): VersionDTO {
    const version: VersionDTO = {
      id: id ?? `seed-version-${number}`,
      projectId,
      number,
      summary: "seed",
      source: "generate",
      issues: null,
      createdAt: new Date(this.clock).toISOString(),
    };
    this.versions.set(version.id, { version, files, plan: structuredClone(plan) });
    this.project(projectId).currentVersionId = version.id;
    if (plan) this.project(projectId).plan = structuredClone(plan);
    return version;
  }

  private strip(project: ProjectDTO & { ownerId: string }): ProjectDTO {
    const { ownerId: _ownerId, ...dto } = project;
    void _ownerId;
    return structuredClone(dto);
  }

  async createProject(input: { id: string; ownerId: string; title: string }): Promise<ProjectDTO> {
    this.enter("createProject");
    return this.seedProject(input);
  }

  async listProjects(ownerId: string): Promise<ProjectSummaryDTO[]> {
    this.enter("listProjects");
    return [...this.projects.values()]
      .filter((project) => project.ownerId === ownerId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((project) => ({
        id: project.id,
        title: project.title,
        icon: project.icon,
        hasVersion: project.currentVersionId !== null,
        published: project.publishedVersionId !== null,
        slug: project.slug,
        updatedAt: project.updatedAt,
      }));
  }

  async getProjectForOwner(projectId: string, ownerId: string): Promise<ProjectDTO | null> {
    this.enter("getProjectForOwner");
    const project = this.projects.get(projectId);
    return project && project.ownerId === ownerId ? this.strip(project) : null;
  }

  async updateProject(projectId: string, patch: ProjectPatch): Promise<ProjectDTO> {
    this.enter("updateProject");
    const project = this.project(projectId);
    Object.assign(project, structuredClone(patch));
    this.touch(project);
    return this.strip(project);
  }

  async listMessages(projectId: string): Promise<MessageDTO[]> {
    this.enter("listMessages");
    return this.messages
      .filter((message) => message.projectId === projectId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((message) => structuredClone(message));
  }

  async insertMessage(message: NewMessage): Promise<MessageDTO> {
    this.enter("insertMessage");
    const dto = toDTO(message);
    this.messages.push(structuredClone(dto));
    return dto;
  }

  async getVersion(projectId: string, versionId: string): Promise<VersionWithFiles | null> {
    this.enter("getVersion");
    const found = this.versions.get(versionId);
    return found && found.version.projectId === projectId ? structuredClone(found) : null;
  }

  async listVersions(projectId: string): Promise<VersionDTO[]> {
    this.enter("listVersions");
    return [...this.versions.values()]
      .filter(({ version }) => version.projectId === projectId)
      .sort((a, b) => b.version.number - a.version.number)
      .map(({ version }) => structuredClone(version));
  }

  async nextVersionNumber(projectId: string): Promise<number> {
    this.enter("nextVersionNumber");
    let latest = 0;
    for (const { version } of this.versions.values()) {
      if (version.projectId === projectId) latest = Math.max(latest, version.number);
    }
    return latest + 1;
  }

  async getActiveRun(projectId: string, now: Date): Promise<ActiveRunDTO | null> {
    this.enter("getActiveRun");
    for (const run of this.runs.values()) {
      const fresh = now.getTime() - run.startedAt.getTime() < ZOMBIE_AFTER_MS;
      if (run.projectId === projectId && run.status === "running" && fresh) {
        return { id: run.id, startedAt: run.startedAt.toISOString() };
      }
    }
    return null;
  }

  async getQuotaUsage(input: QuotaUsageInput): Promise<QuotaUsage> {
    this.enter("getQuotaUsage");
    return this.usage(input);
  }

  private usage({ ownerId, ipHash, since, now }: QuotaUsageInput): QuotaUsage {
    const owner = { runs: 0, refundable: 0 };
    const ip = { runs: 0, refundable: 0 };
    let tokens = 0;
    let inFlightRuns = 0;
    for (const run of this.runs.values()) {
      if (run.startedAt < since) continue;
      const fresh = now.getTime() - run.startedAt.getTime() < ZOMBIE_AFTER_MS;
      const refundable = isRefundableRun({ status: run.status, versionId: run.versionId, stale: !fresh });
      if (run.ownerId === ownerId) {
        owner.runs++;
        if (refundable) owner.refundable++;
      }
      if (run.ipHash === ipHash) {
        ip.runs++;
        if (refundable) ip.refundable++;
      }
      tokens += run.tokensIn + run.tokensOut;
      if (run.status === "running" && fresh) inFlightRuns++;
    }
    return {
      ownerRuns: chargedRuns(owner.runs, owner.refundable),
      ipRuns: chargedRuns(ip.runs, ip.refundable),
      tokens,
      inFlightRuns,
    };
  }

  /** Inserts a run directly, e.g. one of an earlier day or one that died. */
  seedRun(run: Partial<FakeRun> & Pick<FakeRun, "id" | "projectId" | "startedAt">): FakeRun {
    const full: FakeRun = {
      ownerId: "owner-1",
      ipHash: "hash",
      trigger: "message",
      status: "succeeded",
      error: null,
      tokensIn: 0,
      tokensOut: 0,
      versionId: null,
      finishedAt: null,
      ...run,
    };
    this.runs.set(full.id, full);
    return full;
  }

  async startRun(input: StartRunInput): Promise<StartRunResult> {
    this.enter("startRun");
    if (await this.getActiveRun(input.projectId, input.now)) return { ok: false, reason: "busy" };
    this.sweep(input.now);
    if (input.quota) {
      const usage = this.usage({ ...input, since: input.quota.since });
      if (!checkQuota(usage, input.quota.limits).ok) return { ok: false, reason: "quota" };
    }
    this.runs.set(input.runId, {
      id: input.runId,
      projectId: input.projectId,
      ownerId: input.ownerId,
      ipHash: input.ipHash,
      trigger: input.trigger,
      status: "running",
      error: null,
      tokensIn: 0,
      tokensOut: 0,
      versionId: null,
      startedAt: input.now,
      finishedAt: null,
    });
    if (!input.userMessage) return { ok: true, userMessage: null };
    const dto = toDTO(input.userMessage);
    this.messages.push(structuredClone(dto));
    return { ok: true, userMessage: dto };
  }

  async sweepZombieRuns(input: { now: Date; projectId?: string }): Promise<number> {
    this.enter("sweepZombieRuns");
    return this.sweep(input.now, input.projectId);
  }

  private sweep(now: Date, projectId?: string): number {
    let swept = 0;
    for (const run of this.runs.values()) {
      if (run.status !== "running" || (projectId !== undefined && run.projectId !== projectId)) continue;
      if (now.getTime() - run.startedAt.getTime() < ZOMBIE_AFTER_MS) continue;
      run.status = "failed";
      run.error = "no result within 6 minutes";
      run.finishedAt = now;
      swept++;
      const original =
        run.trigger === "message"
          ? this.messages.find((m) => m.runId === run.id && m.role === "user")?.content
          : undefined;
      this.messages.push({
        id: `zombie-card-${run.id}`,
        projectId: run.projectId,
        runId: run.id,
        role: "system",
        agent: null,
        kind: "error",
        content: ZOMBIE_RUN_TEXT,
        data: {
          type: "error",
          code: "internal",
          retryable: original !== undefined,
          request: original === undefined ? null : { trigger: "message", message: original },
        },
        steps: null,
        meta: null,
        createdAt: now.toISOString(),
      });
    }
    return swept;
  }

  async commitVersion(input: CommitVersionInput): Promise<CommitVersionResult> {
    this.enter("commitVersion");
    const project = this.project(input.projectId);
    for (const { version } of this.versions.values()) {
      if (version.projectId === input.projectId && version.number === input.version.number) {
        throw Object.assign(new Error("duplicate version number"), { code: "23505" });
      }
    }
    const version: VersionDTO = {
      id: input.version.id,
      projectId: input.projectId,
      number: input.version.number,
      summary: input.version.summary,
      source: input.version.source,
      issues: input.version.issues,
      createdAt: input.version.createdAt.toISOString(),
    };
    this.versions.set(version.id, structuredClone({ version, files: input.version.files, plan: input.plan }));
    project.currentVersionId = version.id;
    project.plan = structuredClone(input.plan);
    this.touch(project);

    const stored = input.messages.map(toDTO);
    this.messages.push(...structuredClone(stored));

    const run = input.runId ? this.runs.get(input.runId) : undefined;
    if (run?.status === "running" && input.totals) {
      run.status = "succeeded";
      run.versionId = version.id;
      run.tokensIn = input.totals.tokensIn;
      run.tokensOut = input.totals.tokensOut;
      run.finishedAt = input.totals.finishedAt;
    }
    return { version, project: this.strip(project), messages: stored };
  }

  async finishRun(runId: string, input: FinishRunInput): Promise<MessageDTO | null> {
    this.enter("finishRun");
    const run = this.runs.get(runId);
    if (run?.status === "running") {
      run.status = input.status;
      run.error = input.error ?? null;
      run.tokensIn = input.tokensIn;
      run.tokensOut = input.tokensOut;
      run.finishedAt = input.finishedAt;
    }
    if (!input.message) return null;
    const dto = toDTO(input.message);
    this.messages.push(structuredClone(dto));
    return dto;
  }

  async publishProject(projectId: string, input: { slug: string; now: Date }): Promise<ProjectDTO | null> {
    this.enter("publishProject");
    const project = this.project(projectId);
    if (project.currentVersionId === null) return null;
    const slug = project.slug ?? input.slug;
    for (const other of this.projects.values()) {
      if (other.id !== projectId && other.slug === slug) {
        throw Object.assign(new Error("duplicate slug"), { code: "23505" });
      }
    }
    project.slug = slug;
    project.publishedVersionId = project.currentVersionId;
    project.publishedAt = input.now.toISOString();
    this.touch(project);
    return this.strip(project);
  }

  async unpublishProject(projectId: string): Promise<ProjectDTO> {
    this.enter("unpublishProject");
    const project = this.project(projectId);
    project.publishedVersionId = null;
    project.publishedAt = null;
    this.touch(project);
    return this.strip(project);
  }

  async getPublishedApp(slug: string): Promise<PublishedApp | null> {
    this.enter("getPublishedApp");
    for (const project of this.projects.values()) {
      if (project.slug !== slug || project.publishedVersionId === null) continue;
      const found = this.versions.get(project.publishedVersionId);
      if (!found || found.version.projectId !== project.id) return null;
      return structuredClone({
        slug,
        title: project.title,
        icon: project.icon,
        version: found.version,
        files: found.files,
      });
    }
    return null;
  }
}
