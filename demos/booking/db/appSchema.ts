import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

/** The one row that says the sample studio is there, or on its way. */
export const demoSeed = sqliteTable("demo_seed", {
  id: text("id").primaryKey(),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  /** Renewed for as long as something is adding it. */
  aliveAt: integer("alive_at", { mode: "timestamp_ms" }),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" })
})
