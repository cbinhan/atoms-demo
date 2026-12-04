import { existsSync } from "node:fs";

import { defineConfig } from "drizzle-kit";

// Load .env.local for local runs. Variables already set in the shell win, so
// `DATABASE_URL="<production url>" pnpm db:migrate` targets production.
if (existsSync(".env.local")) {
  process.loadEnvFile(".env.local");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  // Only `db:migrate` connects; `db:generate` works without a database.
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
  verbose: true,
});
