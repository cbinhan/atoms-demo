import "server-only";

import { and, asc, desc, eq, gt, isNotNull, max, sql, type SQL } from "drizzle-orm";

import type { ProjectPlan } from "@/lib/agents/schemas";
import { getDb, type Db } from "@/lib/db/client";
import {
  messages,
  projects,
  runs,
  versions,
  type Message,
  type Project,
  type Version,
} from "@/lib/db/schema";
import { IN_FLIGHT_TOKEN_RESERVE, REFUNDS_PER_DAY, type QuotaLimits, type QuotaUsage } from "@/lib/ratelimit";
import type { Issue } from "@/lib/runtime/bridge-messages";
import type {
  ActiveRunDTO,
  ActivityStep,
  AgentName,
  MessageData,
  MessageDTO,
  MessageKind,
  MessageMeta,
  MessageRole,
  ProjectDTO,
  ProjectSummaryDTO,
  VersionDTO,
  VersionSource,
} from "@/lib/sse/events";

/**
 * Data access (SPEC §3). Everything above this layer works with DTOs: dates
 * are ISO strings and internal columns (`owner_id`, `ip_hash`) never leave.
 *
 * Ids and message timestamps come from the caller. Ids, so that the id
 * announced in `agent.started` is the id that gets stored. Timestamps,
 * because all statements of one batch share the database's `now()`, which
 * would leave messages written together without an order.
 */

/** A run still `running` after this long is dead (SPEC §3). */
export const ZOMBIE_RUN_AFTER_MS = 6 * 60 * 1000;

/** The error card left in the chat of a run that died without a word. */
export const ZOMBIE_RUN_TEXT = "这次生成意外中断了，没有完成。";

/**
 * Key of the transaction-level advisory lock that serialises run starts
 * (SPEC §10). Any constant works; it only has to be the same everywhere.
 */
const RUN_START_LOCK_KEY = 7_204_311;

const MAX_LISTED_PROJECTS = 100;

export type NewMessage = {
  id: string;
  projectId: string;
  runId: string | null;
  role: MessageRole;
  agent: AgentName | null;
  kind: MessageKind;
  content: string;
  data: MessageData | null;
  steps: ActivityStep[] | null;
  meta: MessageMeta | null;
  createdAt: Date;
};

/** The plan is not patched: it only changes together with the current version (`commitVersion`). */
export type ProjectPatch = {
  title?: string;
  icon?: string | null;
};

export type VersionWithFiles = {
  version: VersionDTO;
  files: Record<string, string>;
  /** The version's plan snapshot; null for versions stored before migration 0002. */
  plan: ProjectPlan | null;
};

export type RunTrigger = "message" | "fix";
export type FinalRunStatus = "succeeded" | "failed" | "cancelled";

/** Counts runs and tokens of the current quota day (SPEC §10). */
export type QuotaUsageInput = {
  /** Null for a browser without an id: it has started nothing. */
  ownerId: string | null;
  ipHash: string;
  /** Start of the quota day. */
  since: Date;
  now: Date;
};

/** The limits a new run must still be within when it is inserted. */
export type RunQuotaGuard = { limits: QuotaLimits; since: Date };

export type StartRunInput = {
  runId: string;
  projectId: string;
  ownerId: string;
  ipHash: string;
  trigger: RunTrigger;
  /** Stored together with the run; null for a run without a user message. */
  userMessage: NewMessage | null;
  now: Date;
  /**
   * Checked again by the database at the moment of insertion, under a lock
   * that serialises run starts. Null only where no quota applies (tests).
   */
  quota: RunQuotaGuard | null;
};

export type StartRunResult =
  | { ok: true; userMessage: MessageDTO | null }
  /**
   * `busy`: the project already has a running run. `quota`: the quota ran
   * out between the caller's check and the insert (a concurrent start).
   */
  | { ok: false; reason: "busy" | "quota" };

export type RunTotals = { tokensIn: number; tokensOut: number; finishedAt: Date };

export type CommitVersionInput = {
  /** The run that produced the version; null for a restore, which is no run. */
  runId: string | null;
  projectId: string;
  version: {
    id: string;
    /** From `nextVersionNumber`. */
    number: number;
    files: Record<string, string>;
    summary: string;
    source: VersionSource;
    issues: Issue[] | null;
    createdAt: Date;
  };
  /** Stored as the version's snapshot and as the project's current plan (SPEC §3). */
  plan: ProjectPlan;
  /** Alex's message and the version card, or just the card for a restore. */
  messages: NewMessage[];
  /** The run's totals; null together with `runId`. */
  totals: RunTotals | null;
};

export type CommitVersionResult = {
  version: VersionDTO;
  project: ProjectDTO;
  messages: MessageDTO[];
};

/** A published app as `/p/[slug]` serves it: the published version, not the current one. */
export type PublishedApp = {
  slug: string;
  title: string;
  icon: string | null;
  version: VersionDTO;
  files: Record<string, string>;
};

export type FinishRunInput = RunTotals & {
  status: FinalRunStatus;
  error?: string | null;
  /** A system message stored with the final status (error card, "stopped"). */
  message?: NewMessage | null;
};

export interface Repo {
  createProject(input: { id: string; ownerId: string; title: string }): Promise<ProjectDTO>;
  listProjects(ownerId: string): Promise<ProjectSummaryDTO[]>;
  /** Null when the project does not exist or belongs to someone else. */
  getProjectForOwner(projectId: string, ownerId: string): Promise<ProjectDTO | null>;
  updateProject(projectId: string, patch: ProjectPatch): Promise<ProjectDTO>;

  listMessages(projectId: string): Promise<MessageDTO[]>;
  insertMessage(message: NewMessage): Promise<MessageDTO>;

  /** Null unless the version belongs to the project. */
  getVersion(projectId: string, versionId: string): Promise<VersionWithFiles | null>;
  /** All versions of the project without their files, newest first. */
  listVersions(projectId: string): Promise<VersionDTO[]>;
  nextVersionNumber(projectId: string): Promise<number>;

  getActiveRun(projectId: string, now: Date): Promise<ActiveRunDTO | null>;
  /** Runs and tokens used since `since`, for the quota (SPEC §10). */
  getQuotaUsage(input: QuotaUsageInput): Promise<QuotaUsage>;
  /**
   * Creates the run and stores the user's message, unless one is running or
   * the quota has run out. Also fails every zombie run of the site.
   */
  startRun(input: StartRunInput): Promise<StartRunResult>;
  /**
   * Marks runs still `running` after `ZOMBIE_RUN_AFTER_MS` as failed and
   * leaves an error card in their chat (SPEC §3): of one project, or of the
   * whole site. Returns how many it failed.
   */
  sweepZombieRuns(input: { now: Date; projectId?: string }): Promise<number>;
  /**
   * Stores a new version, makes it current, stores the messages that announce
   * it and, for a run, marks the run succeeded, all or nothing. A version
   * number that is already taken fails with a unique violation.
   */
  commitVersion(input: CommitVersionInput): Promise<CommitVersionResult>;
  /** Sets the final status of a run that is still running. */
  finishRun(runId: string, input: FinishRunInput): Promise<MessageDTO | null>;

  /**
   * Publishes the current version, in one statement (SPEC §9): `slug` is only
   * used when the project has none yet. Null when there is no current
   * version. A slug that is already taken fails with a unique violation.
   */
  publishProject(projectId: string, input: { slug: string; now: Date }): Promise<ProjectDTO | null>;
  /** Takes the project offline; the slug stays. */
  unpublishProject(projectId: string): Promise<ProjectDTO>;
  /** Null unless a project with this slug is published. */
  getPublishedApp(slug: string): Promise<PublishedApp | null>;
}

// ---------------------------------------------------------------------------
// Row → DTO
// ---------------------------------------------------------------------------

export function toProjectDTO(row: Project): ProjectDTO {
  return {
    id: row.id,
    title: row.title,
    icon: row.icon,
    plan: row.plan,
    currentVersionId: row.currentVersionId,
    slug: row.slug,
    publishedVersionId: row.publishedVersionId,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toMessageDTO(row: Message | NewMessage): MessageDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    runId: row.runId,
    role: row.role,
    agent: row.agent,
    kind: row.kind,
    content: row.content,
    data: row.data,
    steps: row.steps,
    meta: row.meta,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toVersionDTO(row: Omit<Version, "files" | "plan">): VersionDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    number: row.number,
    summary: row.summary,
    source: row.source,
    issues: row.issues,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Postgres unique violation, wherever the driver or Drizzle put the code. */
export function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth++) {
    if ((current as { code?: unknown }).code === "23505") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

// ---------------------------------------------------------------------------
// SQL shared by the quota check and the guarded insert
// ---------------------------------------------------------------------------

const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`;

/**
 * One row of usage since the start of the quota day. The same query feeds
 * `getQuotaUsage`, whose result `checkQuota` judges, and the guarded insert
 * of `startRun`, so both count the same way. Raw SQL: the guarded insert
 * needs it as a subquery inside `INSERT … SELECT`.
 */
function quotaUsageSql({ ownerId, ipHash, since, now }: QuotaUsageInput): SQL {
  const freshAfter = new Date(now.getTime() - ZOMBIE_RUN_AFTER_MS);
  // `isRefundableRun`: failed without a version, or about to be failed so by a sweep.
  const refundable = sql`version_id is null
    and (status = 'failed' or (status = 'running' and started_at <= ${ts(freshAfter)}))`;
  // `chargedRuns`: all of the day's runs, less those given back, up to the cap.
  return sql`select
      (count(*) filter (where owner_id = ${ownerId})
        - least(count(*) filter (where owner_id = ${ownerId} and ${refundable}), ${REFUNDS_PER_DAY}))::int as owner_runs,
      (count(*) filter (where ip_hash = ${ipHash})
        - least(count(*) filter (where ip_hash = ${ipHash} and ${refundable}), ${REFUNDS_PER_DAY}))::int as ip_runs,
      coalesce(sum(tokens_in + tokens_out), 0)::bigint as tokens,
      count(*) filter (where status = 'running' and started_at > ${ts(freshAfter)})::int as in_flight
    from runs
    where started_at >= ${ts(since)}`;
}

/** The rule of `checkQuota`, as a condition on the row of `quotaUsageSql`. */
function withinQuotaSql(limits: QuotaLimits): SQL {
  return sql`usage.owner_runs < ${limits.runsPerOwner}
    and usage.ip_runs < ${limits.runsPerIp}
    and usage.tokens + usage.in_flight * ${IN_FLIGHT_TOKEN_RESERVE} < ${limits.dailyTokenBudget}`;
}

type QuotaUsageRow = { owner_runs: unknown; ip_runs: unknown; tokens: unknown; in_flight: unknown };

function toQuotaUsage(row: QuotaUsageRow | undefined): QuotaUsage {
  return {
    ownerRuns: Number(row?.owner_runs ?? 0),
    ipRuns: Number(row?.ip_runs ?? 0),
    tokens: Number(row?.tokens ?? 0),
    inFlightRuns: Number(row?.in_flight ?? 0),
  };
}

/**
 * Fails the zombie runs and, in the same statement, writes one error card
 * per run it failed. Only the statement that flips a run from `running`
 * writes its card: a second sweep at the same moment waits for the first
 * one's row lock, then finds the run no longer running. The card can retry
 * a message run with the user's original text; a fix run's issues are not
 * stored, so that card has no retry.
 */
function sweepZombiesSql(now: Date, projectId?: string): SQL {
  const cutoff = new Date(now.getTime() - ZOMBIE_RUN_AFTER_MS);
  const scope = projectId ? sql`and project_id = ${projectId}::uuid` : sql``;
  return sql`with swept as (
      update runs
      set status = 'failed', error = 'no result within 6 minutes', finished_at = ${ts(now)}
      where status = 'running' and started_at < ${ts(cutoff)} ${scope}
      returning id, project_id, "trigger"
    )
    insert into messages (project_id, run_id, role, kind, content, data, created_at)
    select
      s.project_id, s.id, 'system', 'error', ${ZOMBIE_RUN_TEXT},
      jsonb_build_object(
        'type', 'error',
        'code', 'internal',
        'retryable', u.content is not null,
        'request', case when u.content is null then null
          else jsonb_build_object('trigger', 'message', 'message', u.content) end
      ),
      ${ts(now)}
    from swept s
    left join lateral (
      select m.content from messages m
      where m.project_id = s.project_id and m.run_id = s.id and m.role = 'user'
      limit 1
    ) u on s."trigger" = 'message'
    returning id`;
}

const jsonbOrNull = (value: unknown) => (value === null ? sql`null` : sql`${JSON.stringify(value)}::jsonb`);

// ---------------------------------------------------------------------------
// Drizzle implementation
// ---------------------------------------------------------------------------

export function createRepo(db: Db): Repo {
  const requireRow = <T>(row: T | undefined, what: string): T => {
    if (row === undefined) throw new Error(`${what} not found`);
    return row;
  };

  const getActiveRun = async (projectId: string, now: Date): Promise<ActiveRunDTO | null> => {
    const cutoff = new Date(now.getTime() - ZOMBIE_RUN_AFTER_MS);
    const [row] = await db
      .select({ id: runs.id, startedAt: runs.startedAt })
      .from(runs)
      .where(and(eq(runs.projectId, projectId), eq(runs.status, "running"), gt(runs.startedAt, cutoff)))
      .limit(1);
    return row ? { id: row.id, startedAt: row.startedAt.toISOString() } : null;
  };

  /** Applies only while the run is still running, so a late writer cannot undo a final status. */
  const finishRunQuery = (runId: string, values: Partial<typeof runs.$inferInsert>) =>
    db
      .update(runs)
      .set(values)
      .where(and(eq(runs.id, runId), eq(runs.status, "running")));

  return {
    async createProject({ id, ownerId, title }) {
      const [row] = await db.insert(projects).values({ id, ownerId, title }).returning();
      return toProjectDTO(requireRow(row, "project"));
    },

    async listProjects(ownerId) {
      const rows = await db
        .select({
          id: projects.id,
          title: projects.title,
          icon: projects.icon,
          currentVersionId: projects.currentVersionId,
          publishedVersionId: projects.publishedVersionId,
          slug: projects.slug,
          updatedAt: projects.updatedAt,
        })
        .from(projects)
        .where(eq(projects.ownerId, ownerId))
        .orderBy(desc(projects.updatedAt))
        .limit(MAX_LISTED_PROJECTS);
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        icon: row.icon,
        hasVersion: row.currentVersionId !== null,
        published: row.publishedVersionId !== null,
        slug: row.slug,
        updatedAt: row.updatedAt.toISOString(),
      }));
    },

    async getProjectForOwner(projectId, ownerId) {
      const [row] = await db
        .select()
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.ownerId, ownerId)))
        .limit(1);
      return row ? toProjectDTO(row) : null;
    },

    async updateProject(projectId, patch) {
      const [row] = await db.update(projects).set(patch).where(eq(projects.id, projectId)).returning();
      return toProjectDTO(requireRow(row, "project"));
    },

    async listMessages(projectId) {
      const rows = await db
        .select()
        .from(messages)
        .where(eq(messages.projectId, projectId))
        .orderBy(asc(messages.createdAt), asc(messages.id));
      return rows.map(toMessageDTO);
    },

    async insertMessage(message) {
      await db.insert(messages).values(message);
      return toMessageDTO(message);
    },

    async getVersion(projectId, versionId) {
      const [row] = await db
        .select()
        .from(versions)
        .where(and(eq(versions.id, versionId), eq(versions.projectId, projectId)))
        .limit(1);
      return row ? { version: toVersionDTO(row), files: row.files, plan: row.plan } : null;
    },

    async listVersions(projectId) {
      const rows = await db
        .select({
          id: versions.id,
          projectId: versions.projectId,
          number: versions.number,
          summary: versions.summary,
          source: versions.source,
          issues: versions.issues,
          createdAt: versions.createdAt,
        })
        .from(versions)
        .where(eq(versions.projectId, projectId))
        .orderBy(desc(versions.number));
      return rows.map(toVersionDTO);
    },

    async nextVersionNumber(projectId) {
      const [row] = await db
        .select({ latest: max(versions.number) })
        .from(versions)
        .where(eq(versions.projectId, projectId));
      return (row?.latest ?? 0) + 1;
    },

    getActiveRun,

    async getQuotaUsage(input) {
      const result = await db.execute<QuotaUsageRow>(quotaUsageSql(input));
      return toQuotaUsage(result.rows[0]);
    },

    async startRun(input) {
      if (await getActiveRun(input.projectId, input.now)) return { ok: false, reason: "busy" };

      const { quota, userMessage } = input;
      const usage = quotaUsageSql({
        ownerId: input.ownerId,
        ipHash: input.ipHash,
        since: quota?.since ?? input.now,
        now: input.now,
      });
      const insertRun = db.execute<{ id: string }>(sql`insert into runs
          (id, project_id, owner_id, ip_hash, "trigger", status, started_at)
        select ${input.runId}::uuid, ${input.projectId}::uuid, ${input.ownerId}, ${input.ipHash},
          ${input.trigger}, 'running', ${ts(input.now)}
        from (${usage}) as usage
        where ${quota ? withinQuotaSql(quota.limits) : sql`true`}
        returning id`);
      // Stored only if the run above was.
      const insertMessage = userMessage
        ? db.execute(sql`insert into messages
              (id, project_id, run_id, role, agent, kind, content, data, steps, meta, created_at)
            select ${userMessage.id}::uuid, ${userMessage.projectId}::uuid, ${userMessage.runId}::uuid,
              ${userMessage.role}, ${userMessage.agent}, ${userMessage.kind}, ${userMessage.content},
              ${jsonbOrNull(userMessage.data)}, ${jsonbOrNull(userMessage.steps)}, ${jsonbOrNull(userMessage.meta)},
              ${ts(userMessage.createdAt)}
            where exists (select 1 from runs where id = ${input.runId}::uuid)`)
        : null;

      // One transaction. The lock makes concurrent starts take turns, and
      // under READ COMMITTED each later statement reads a fresh snapshot, so
      // the guarded insert sees every run started before it. Zombies are
      // failed first, so that they no longer count as runs in flight.
      const lock = db.execute(sql`select pg_advisory_xact_lock(${sql.raw(String(RUN_START_LOCK_KEY))})`);
      const sweep = db.execute(sweepZombiesSql(input.now));
      let inserted: number;
      try {
        if (insertMessage) {
          const [, , runResult] = await db.batch([lock, sweep, insertRun, insertMessage]);
          inserted = runResult.rows.length;
        } else {
          const [, , runResult] = await db.batch([lock, sweep, insertRun]);
          inserted = runResult.rows.length;
        }
      } catch (error) {
        // Lost a race with another request: the partial unique index on
        // running runs rejected the insert.
        if (isUniqueViolation(error)) return { ok: false, reason: "busy" };
        throw error;
      }
      if (inserted === 0) return { ok: false, reason: "quota" };
      return { ok: true, userMessage: userMessage ? toMessageDTO(userMessage) : null };
    },

    async sweepZombieRuns({ now, projectId }) {
      const result = await db.execute(sweepZombiesSql(now, projectId));
      return result.rows.length;
    },

    async commitVersion(input) {
      const { version, runId, totals } = input;
      const finishRun =
        runId && totals
          ? [
              finishRunQuery(runId, {
                status: "succeeded",
                versionId: version.id,
                tokensIn: totals.tokensIn,
                tokensOut: totals.tokensOut,
                finishedAt: totals.finishedAt,
              }),
            ]
          : [];
      const [versionRows, projectRows] = await db.batch([
        db
          .insert(versions)
          .values({
            id: version.id,
            projectId: input.projectId,
            number: version.number,
            files: version.files,
            summary: version.summary,
            source: version.source,
            issues: version.issues,
            plan: input.plan,
            createdAt: version.createdAt,
          })
          .returning(),
        db
          .update(projects)
          .set({ currentVersionId: version.id, plan: input.plan })
          .where(eq(projects.id, input.projectId))
          .returning(),
        ...finishRun,
        ...input.messages.map((message) => db.insert(messages).values(message)),
      ]);

      return {
        version: toVersionDTO(requireRow(versionRows[0], "version")),
        project: toProjectDTO(requireRow(projectRows[0], "project")),
        messages: input.messages.map(toMessageDTO),
      };
    },

    async finishRun(runId, input) {
      const update = finishRunQuery(runId, {
        status: input.status,
        error: input.error ?? null,
        tokensIn: input.tokensIn,
        tokensOut: input.tokensOut,
        finishedAt: input.finishedAt,
      });
      if (input.message) {
        await db.batch([update, db.insert(messages).values(input.message)]);
        return toMessageDTO(input.message);
      }
      await update;
      return null;
    },

    async publishProject(projectId, { slug, now }) {
      const [row] = await db
        .update(projects)
        .set({
          // Keeps the slug of an earlier publish, so the link never changes.
          slug: sql`coalesce(${projects.slug}, ${slug})`,
          publishedVersionId: sql`${projects.currentVersionId}`,
          publishedAt: now,
        })
        .where(and(eq(projects.id, projectId), isNotNull(projects.currentVersionId)))
        .returning();
      return row ? toProjectDTO(row) : null;
    },

    async unpublishProject(projectId) {
      const [row] = await db
        .update(projects)
        .set({ publishedVersionId: null, publishedAt: null })
        .where(eq(projects.id, projectId))
        .returning();
      return toProjectDTO(requireRow(row, "project"));
    },

    async getPublishedApp(slug) {
      const [row] = await db
        .select({
          slug: projects.slug,
          title: projects.title,
          icon: projects.icon,
          version: {
            id: versions.id,
            projectId: versions.projectId,
            number: versions.number,
            summary: versions.summary,
            source: versions.source,
            issues: versions.issues,
            createdAt: versions.createdAt,
          },
          files: versions.files,
        })
        .from(projects)
        // Both conditions: the published version must belong to this project.
        .innerJoin(
          versions,
          and(eq(versions.id, projects.publishedVersionId), eq(versions.projectId, projects.id)),
        )
        .where(eq(projects.slug, slug))
        .limit(1);
      if (!row?.slug) return null;
      return {
        slug: row.slug,
        title: row.title,
        icon: row.icon,
        version: toVersionDTO(row.version),
        files: row.files,
      };
    },
  };
}

let cached: Repo | undefined;

export function getRepo(): Repo {
  cached ??= createRepo(getDb());
  return cached;
}
