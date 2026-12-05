import { sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { ProjectPlan } from "@/lib/agents/schemas";
import type { Issue } from "@/lib/runtime/bridge-messages";
import type { ActivityStep, MessageData, MessageMeta } from "@/lib/sse/events";

/**
 * Data model (SPEC §3). Enum-like columns are plain `text` typed in TS, so
 * adding a value later needs no Postgres enum migration.
 *
 * jsonb columns are typed with `$type`, which is compile-time only: the
 * database does not check their shape.
 */

export const MESSAGE_ROLES = ["user", "agent", "system"] as const;
export const AGENT_NAMES = ["mike", "alex"] as const;
export const MESSAGE_KINDS = ["text", "plan", "code", "version", "error"] as const;
export const VERSION_SOURCES = ["generate", "edit", "fix", "restore"] as const;
export const RUN_TRIGGERS = ["message", "fix"] as const;
export const RUN_STATUSES = ["running", "succeeded", "failed", "cancelled"] as const;

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id").notNull(),
    title: text("title").notNull().default(""),
    icon: text("icon"),
    // Always the current version's plan, null without a version (SPEC §3).
    plan: jsonb("plan").$type<ProjectPlan>(),
    // No FK to versions: projects <-> versions would be a circular reference.
    // "Both ids belong to this project" (SPEC §3) is enforced in the repo layer.
    currentVersionId: uuid("current_version_id"),
    slug: text("slug").unique(),
    publishedVersionId: uuid("published_version_id"),
    publishedAt: timestamptz("published_at"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at")
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index("projects_owner_id_idx").on(t.ownerId)],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    runId: uuid("run_id"),
    role: text("role", { enum: MESSAGE_ROLES }).notNull(),
    agent: text("agent", { enum: AGENT_NAMES }),
    kind: text("kind", { enum: MESSAGE_KINDS }).notNull(),
    content: text("content").notNull().default(""),
    data: jsonb("data").$type<MessageData>(),
    steps: jsonb("steps").$type<ActivityStep[]>(),
    meta: jsonb("meta").$type<MessageMeta>(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (t) => [index("messages_project_id_created_at_idx").on(t.projectId, t.createdAt)],
);

export const versions = pgTable(
  "versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    files: jsonb("files").$type<Record<string, string>>().notNull(),
    summary: text("summary").notNull().default(""),
    source: text("source", { enum: VERSION_SOURCES }).notNull(),
    issues: jsonb("issues").$type<Issue[]>(),
    // The plan this version was built to (SPEC §3). Null for versions stored
    // before migration 0002, except each project's current one.
    plan: jsonb("plan").$type<ProjectPlan>(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (t) => [unique("versions_project_id_number_unique").on(t.projectId, t.number)],
);

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    ownerId: text("owner_id").notNull(),
    ipHash: text("ip_hash").notNull(),
    trigger: text("trigger", { enum: RUN_TRIGGERS }).notNull(),
    status: text("status", { enum: RUN_STATUSES }).notNull().default("running"),
    error: text("error"),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    versionId: uuid("version_id"),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [
    index("runs_owner_id_started_at_idx").on(t.ownerId, t.startedAt),
    index("runs_ip_hash_started_at_idx").on(t.ipHash, t.startedAt),
    // At most one running run per project (SPEC §3): a second insert fails
    // with a unique violation, which the repo reports as "busy".
    uniqueIndex("runs_one_running_per_project_idx")
      .on(t.projectId)
      .where(sql`${t.status} = 'running'`),
  ],
);

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
export type Version = typeof versions.$inferSelect;
export type NewVersion = typeof versions.$inferInsert;
export type Run = typeof runs.$inferSelect;
export type NewRun = typeof runs.$inferInsert;
