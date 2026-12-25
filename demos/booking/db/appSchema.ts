import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

/** The one row that says the sample studio is there, or on its way. */
export const demoSeed = sqliteTable("demo_seed", {
  id: text("id").primaryKey(),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" })
})
