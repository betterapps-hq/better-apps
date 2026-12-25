import { relations } from "drizzle-orm"
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core"

export const domain = sqliteTable(
  "domain",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").default("").notNull(),
    hostname: text("hostname").notNull(),
    slot: integer("slot").notNull(),
    kindSlot: integer("kind_slot").notNull(),
    claimedHostname: text("claimed_hostname").unique(),
    ownershipToken: text("ownership_token"),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    certificate: text("certificate").notNull(),
    records: text("records", { mode: "json" }),
    providerId: text("provider_id"),
    releasingAt: integer("releasing_at", { mode: "timestamp_ms" }),
    primaryOf: text("primary_of").unique(),
    error: text("error"),
    attempts: integer("attempts").default(0).notNull(),
    checkToken: text("check_token"),
    checkingSince: integer("checking_since", { mode: "timestamp_ms" }),
    nextCheckAt: integer("next_check_at", { mode: "timestamp_ms" }),
    lastCheckedAt: integer("last_checked_at", { mode: "timestamp_ms" }),
    verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    createdBy: text("created_by")
  },
  (table) => [
    index("domain_by_org").on(table.orgId, table.createdAt),
    uniqueIndex("domain_org_hostname").on(table.orgId, table.hostname),
    uniqueIndex("domain_org_slot").on(table.orgId, table.slot),
    uniqueIndex("domain_org_kind_slot").on(table.orgId, table.kind, table.kindSlot)
  ]
)

export const shortLink = sqliteTable(
  "short_link",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    scope: text("scope").default("").notNull(),
    owner: text("owner").notNull(),
    orgId: text("org_id").default("").notNull(),
    createdBy: text("created_by").notNull(),
    url: text("url"),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    grantsView: integer("grants_view", { mode: "boolean" }).default(false).notNull(),
    metadata: text("metadata", { mode: "json" }),
    forEmail: text("for_email"),
    forName: text("for_name"),
    signIn: integer("sign_in", { mode: "boolean" }).default(false).notNull(),
    enabled: integer("enabled", { mode: "boolean" }).default(true).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
    expiryToken: text("expiry_token"),
    clicks: integer("clicks").default(0).notNull(),
    lastClickedAt: integer("last_clicked_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    uniqueIndex("short_link_code").on(table.code, table.scope),
    index("short_link_by_owner").on(table.owner, table.orgId, table.createdAt),
    index("short_link_by_maker").on(table.createdBy, table.orgId, table.createdAt),
    index("short_link_by_org").on(table.orgId, table.createdAt),
    index("short_link_by_subject").on(table.subjectType, table.subjectId, table.createdAt),
    index("short_link_by_person").on(table.forEmail, table.orgId)
  ]
)

export const shortLinkClick = sqliteTable(
  "short_link_click",
  {
    id: text("id").primaryKey(),
    linkId: text("link_id")
      .notNull()
      .references(() => shortLink.id, { onDelete: "cascade" }),
    clickedAt: integer("clicked_at", { mode: "timestamp_ms" }).notNull(),
    host: text("host"),
    country: text("country"),
    referrer: text("referrer"),
    outcome: text("outcome").default("opened").notNull(),
    slot: integer("slot", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("short_link_click_by_link").on(table.linkId, table.slot)]
)

export const attachmentFile = sqliteTable(
  "attachment_file",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").default("").notNull(),
    owner: text("owner"),
    createdBy: text("created_by").notNull(),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    storageKey: text("storage_key").notNull(),
    status: text("status", { enum: ["pending", "ready", "deleted"] })
      .default("pending")
      .notNull(),
    subjectType: text("subject_type"),
    target: text("target"),
    uploadTokenHash: text("upload_token_hash"),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
    uploadClosesAt: integer("upload_closes_at", {
      mode: "timestamp_ms"
    }).notNull(),
    etag: text("etag"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    uploadedAt: integer("uploaded_at", { mode: "timestamp_ms" })
  },
  (table) => [
    index("attachment_file_by_owner").on(table.owner, table.createdAt),
    index("attachment_file_by_creator").on(table.createdBy, table.status),
    index("attachment_file_by_expiry").on(table.status, table.expiresAt),
    index("attachment_file_by_closing").on(table.status, table.uploadClosesAt)
  ]
)

export const attachment = sqliteTable(
  "attachment",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => attachmentFile.id, { onDelete: "cascade" }),
    orgId: text("org_id").default("").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    position: integer("position").default(0).notNull(),
    slot: integer("slot").default(0).notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    uniqueIndex("attachment_by_file_on_record").on(table.subjectType, table.subjectId, table.orgId, table.fileId),
    uniqueIndex("attachment_slot").on(table.subjectType, table.subjectId, table.orgId, table.slot),
    index("attachment_by_file").on(table.fileId),
    index("attachment_by_creator").on(table.createdBy)
  ]
)

export const attachmentRemoval = sqliteTable(
  "attachment_removal",
  {
    id: text("id").primaryKey(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("attachment_removal_by_time").on(table.createdAt)]
)

export const attachmentMove = sqliteTable(
  "attachment_move",
  {
    id: text("id").primaryKey(),
    toOrgId: text("to_org_id").default("").notNull(),
    deleted: integer("deleted", { mode: "boolean" }).default(false).notNull(),
    claim: text("claim").notNull(),
    heldAt: integer("held_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("attachment_move_by_time").on(table.heldAt)]
)

export const betterAppsEvent = sqliteTable(
  "better_apps_event",
  {
    id: text("id").primaryKey(),
    feature: text("feature").notNull(),
    type: text("type").notNull(),
    data: text("data", { mode: "json" }),
    actor: text("actor", { mode: "json" }),
    author: text("author", { mode: "json" }),
    silent: integer("silent", { mode: "boolean" }).default(false).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    availableAt: integer("available_at", { mode: "timestamp_ms" }).notNull(),
    attempts: integer("attempts").default(0).notNull(),
    lastError: text("last_error")
  },
  (table) => [index("betterAppsEvent_availableAt_idx").on(table.availableAt)]
)

export const shortLinkRelations = relations(shortLink, ({ many }) => ({
  shortLinkClicks: many(shortLinkClick)
}))

export const shortLinkClickRelations = relations(shortLinkClick, ({ one }) => ({
  shortLink: one(shortLink, {
    fields: [shortLinkClick.linkId],
    references: [shortLink.id]
  })
}))

export const attachmentFileRelations = relations(attachmentFile, ({ many }) => ({
  attachments: many(attachment)
}))

export const attachmentRelations = relations(attachment, ({ one }) => ({
  attachmentFile: one(attachmentFile, {
    fields: [attachment.fileId],
    references: [attachmentFile.id]
  })
}))
