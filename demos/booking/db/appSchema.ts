import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { StandInRecord } from "../src/scheduling/types"

/**
 * Everything the scheduling stand-in keeps: event types, classes, bookings and working hours, each as one JSON value.
 * `@better-apps/scheduling` brings its own tables, and this one goes.
 */
export const schedulingStandIn = sqliteTable(
  "scheduling_stand_in",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    data: text("data", { mode: "json" }).$type<StandInRecord>().notNull()
  },
  (table) => [index("scheduling_stand_in_org_idx").on(table.orgId)]
)

/** The one row that says the sample studio is there, or on its way. */
export const demoSeed = sqliteTable("demo_seed", {
  id: text("id").primaryKey(),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" })
})
