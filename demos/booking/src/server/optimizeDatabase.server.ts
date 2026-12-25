import { db, sql } from "void/db"

/** Counts what's in the tables, so the database picks the right index. Scheduling asks for this on SQLite and D1. */
export async function optimizeDatabase(): Promise<void> {
  await db.run(sql`PRAGMA optimize`)
}
