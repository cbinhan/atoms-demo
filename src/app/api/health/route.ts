import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { getDb } from "@/lib/db/client";

function describeError(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "UnknownError";
  // Never log connection strings (they embed credentials).
  return text.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgres://[redacted]");
}

export async function GET() {
  // Always run at request time; never prerender a health check.
  await connection();

  const time = new Date().toISOString();
  const headers = { "Cache-Control": "no-store" };

  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ ok: true, db: "ok", time }, { headers });
  } catch (error) {
    console.error(`[health] database check failed: ${describeError(error)}`);
    return Response.json({ ok: false, db: "error", time }, { status: 503, headers });
  }
}
