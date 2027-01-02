import { organization, user } from "./authSchema"
import { index, primaryKey, table, text, time } from "./columns"

/**
 * The pages of each space, which is a Better Auth organization. A page's text lives in its room. The title and words
 * here are copied from it, for lists and search.
 */
export const page = table(
  "page",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    words: text("words").notNull(),
    createdAt: time("created_at").notNull(),
    changedAt: time("changed_at").notNull(),
    /** Whoever changed it last, or `null` once they're gone. */
    changedBy: text("changed_by").references(() => user.id, { onDelete: "set null" })
  },
  (table) => [index("page_org_changed_idx").on(table.orgId, table.changedAt)]
)

/** When each person last looked at their mentions in a space, so newer ones can be counted. */
export const mentionsSeen = table(
  "mentions_seen",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    orgId: text("org_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    seenAt: time("seen_at").notNull()
  },
  (table) => [primaryKey({ columns: [table.userId, table.orgId] })]
)

/** The one row that says the sample space is there, or on its way. */
export const demoSeed = table("demo_seed", {
  id: text("id").primaryKey(),
  startedAt: time("started_at").notNull(),
  finishedAt: time("finished_at")
})
