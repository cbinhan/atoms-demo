import "server-only";

import { neon } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";

import { getEnv } from "@/lib/env";

import * as schema from "./schema";

export type Db = NeonHttpDatabase<typeof schema>;

let db: Db | undefined;

/** Lazily created so that importing this module never reads env at build time. */
export function getDb(): Db {
  db ??= drizzle({ client: neon(getEnv().DATABASE_URL), schema });
  return db;
}
