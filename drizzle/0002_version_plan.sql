ALTER TABLE "versions" ADD COLUMN "plan" jsonb;--> statement-breakpoint
-- Backfill (SPEC §3): only each project's current version can get its plan
-- back, because projects.plan has been the current version's plan; older
-- versions stay null and are restored with the fallback rule of SPEC §9.
UPDATE "versions" SET "plan" = "projects"."plan" FROM "projects" WHERE "projects"."current_version_id" = "versions"."id" AND "projects"."plan" IS NOT NULL;--> statement-breakpoint
-- A project without a version has no plan: a first run that was stopped or
-- failed used to leave one behind.
UPDATE "projects" SET "plan" = NULL WHERE "current_version_id" IS NULL AND "plan" IS NOT NULL;
