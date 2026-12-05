import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { getDb } from "@/lib/db/client";
import { describeErrorForLog } from "@/lib/redact";

export async function GET() {
  // Always run at request time; never prerender a health check.
  await connection();

  const time = new Date().toISOString();
  const headers = { "Cache-Control": "no-store" };

  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ ok: true, db: "ok", time }, { headers });
  } catch (error) {
    console.error(`[health] database check failed: ${describeErrorForLog(error)}`);
    return Response.json({ ok: false, db: "error", time }, { status: 503, headers });
  }
}
