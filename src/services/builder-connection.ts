import { sql } from "drizzle-orm";
import { db } from "@/db/client";
import { kvStore } from "@/db/schema";

// An indexed update only touches a builder who explicitly requested a short-lived check.
export async function markBuilderConnection(owner: string) {
  await db()
    .update(kvStore)
    .set({ value: { status: "connected" } })
    .where(sql`key=${"builder-mcp-optin:" + owner} and expires_at>now() and value->>'status'='waiting'`);
}
