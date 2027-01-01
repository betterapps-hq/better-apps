import { pgTable, text, timestamp } from "drizzle-orm/pg-core"
export * from "./appSchema"
export * from "./authSchema"

// The app reads these columns directly. Better Apps owns the full tables and their migrations.
export const btapCommentsThread = pgTable("btap_comments_thread", { id: text("id"), subjectId: text("subject_id") })
export const btapShortLinksLink = pgTable("btap_short_links_link", {
  orgId: text("org_id"),
  subjectId: text("subject_id"),
  expiresAt: timestamp("expires_at", { withTimezone: true })
})
