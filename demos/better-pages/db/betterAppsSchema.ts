import { relations } from "drizzle-orm"
import { foreignKey, sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core"

export const btapCommentsThread = sqliteTable(
  "btap_comments_thread",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").default("").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    visibility: text("visibility").default("default").notNull(),
    anchorKind: text("anchor_kind"),
    anchor: text("anchor", { mode: "json" }),
    anchorVersion: text("anchor_version"),
    status: text("status", { enum: ["open", "resolved"] })
      .default("open")
      .notNull(),
    resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
    resolvedBy: text("resolved_by"),
    resolvedByType: text("resolved_by_type", {
      enum: ["user", "external", "guest", "system"]
    }),
    createdBy: text("created_by").notNull(),
    createdByType: text("created_by_type", {
      enum: ["user", "external", "guest", "system"]
    })
      .default("user")
      .notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    lastActivityAt: integer("last_activity_at", {
      mode: "timestamp_ms"
    }).notNull(),
    commentCount: integer("comment_count").default(0).notNull(),
    metadata: text("metadata", { mode: "json" })
  },
  (table) => [
    index("btapCommentsThread_subjectType_subjectId_orgId_las_35ea03de_idx").on(
      table.subjectType,
      table.subjectId,
      table.orgId,
      table.lastActivityAt
    ),
    index("btapCommentsThread_subjectType_subjectId_orgId_createdAt_idx").on(
      table.subjectType,
      table.subjectId,
      table.orgId,
      table.createdAt
    )
  ]
)

export const btapCommentsComment = sqliteTable(
  "btap_comments_comment",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull(),
    orgId: text("org_id").default("").notNull(),
    authorType: text("author_type", {
      enum: ["user", "external", "guest", "system"]
    }).notNull(),
    authorId: text("author_id").notNull(),
    authorName: text("author_name"),
    text: text("text").default("").notNull(),
    body: text("body", { mode: "json" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    editedAt: integer("edited_at", { mode: "timestamp_ms" }),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    metadata: text("metadata", { mode: "json" })
  },
  (table) => [
    foreignKey({
      name: "btap_comments_comment_thread_id_fk",
      columns: [table.threadId],
      foreignColumns: [btapCommentsThread.id]
    }).onDelete("cascade"),
    index("btapCommentsComment_threadId_createdAt_idx").on(table.threadId, table.createdAt),
    index("btapCommentsComment_authorType_authorId_idx").on(table.authorType, table.authorId)
  ]
)

export const btapMentionsMention = sqliteTable(
  "btap_mentions_mention",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").default("").notNull(),
    userId: text("user_id").notNull(),
    authorId: text("author_id"),
    feature: text("feature").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    groupId: text("group_id"),
    excerpt: text("excerpt"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    index("btapMentionsMention_userId_orgId_createdAt_idx").on(table.userId, table.orgId, table.createdAt),
    uniqueIndex("btapMentionsMention_subjectType_subjectId_userId_uidx").on(
      table.subjectType,
      table.subjectId,
      table.userId
    ),
    index("btapMentionsMention_feature_groupId_idx").on(table.feature, table.groupId),
    index("btapMentionsMention_authorId_idx").on(table.authorId)
  ]
)

export const btapReactionsReaction = sqliteTable(
  "btap_reactions_reaction",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").default("").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    userId: text("user_id").notNull(),
    emoji: text("emoji").notNull(),
    slot: integer("slot").default(0).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    uniqueIndex("btapReactionsReaction_subjectType_subjectId_orgId_1b3b2db9_uidx").on(
      table.subjectType,
      table.subjectId,
      table.orgId,
      table.userId,
      table.emoji
    ),
    uniqueIndex("btapReactionsReaction_subjectType_subjectId_orgId_a35e873f_uidx").on(
      table.subjectType,
      table.subjectId,
      table.orgId,
      table.userId,
      table.slot
    ),
    index("btapReactionsReaction_subjectType_subjectId_orgId__f31a0553_idx").on(
      table.subjectType,
      table.subjectId,
      table.orgId,
      table.emoji,
      table.createdAt
    ),
    index("btapReactionsReaction_userId_idx").on(table.userId)
  ]
)

export const btapReactionsRemoval = sqliteTable(
  "btap_reactions_removal",
  {
    id: text("id").primaryKey(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("btapReactionsRemoval_createdAt_idx").on(table.createdAt)]
)

export const btapReactionsMove = sqliteTable(
  "btap_reactions_move",
  {
    id: text("id").primaryKey(),
    toOrgId: text("to_org_id").default("").notNull(),
    deleted: integer("deleted", { mode: "boolean" }).default(false).notNull(),
    claim: text("claim").notNull(),
    heldAt: integer("held_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("btapReactionsMove_heldAt_idx").on(table.heldAt)]
)

export const btapShortLinksLink = sqliteTable(
  "btap_short_links_link",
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
    uniqueIndex("btapShortLinksLink_code_scope_uidx").on(table.code, table.scope),
    index("btapShortLinksLink_owner_orgId_createdAt_idx").on(table.owner, table.orgId, table.createdAt),
    index("btapShortLinksLink_createdBy_orgId_createdAt_idx").on(table.createdBy, table.orgId, table.createdAt),
    index("btapShortLinksLink_orgId_createdAt_idx").on(table.orgId, table.createdAt),
    index("btapShortLinksLink_subjectType_subjectId_createdAt_idx").on(
      table.subjectType,
      table.subjectId,
      table.createdAt
    ),
    index("btapShortLinksLink_forEmail_orgId_idx").on(table.forEmail, table.orgId)
  ]
)

export const btapShortLinksClick = sqliteTable(
  "btap_short_links_click",
  {
    id: text("id").primaryKey(),
    linkId: text("link_id").notNull(),
    clickedAt: integer("clicked_at", { mode: "timestamp_ms" }).notNull(),
    host: text("host"),
    country: text("country"),
    referrer: text("referrer"),
    outcome: text("outcome").default("opened").notNull(),
    slot: integer("slot", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_short_links_click_link_id_fk",
      columns: [table.linkId],
      foreignColumns: [btapShortLinksLink.id]
    }).onDelete("cascade"),
    index("btapShortLinksClick_linkId_slot_idx").on(table.linkId, table.slot)
  ]
)

export const btapAttachmentsFile = sqliteTable(
  "btap_attachments_file",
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
    index("btapAttachmentsFile_owner_createdAt_idx").on(table.owner, table.createdAt),
    index("btapAttachmentsFile_createdBy_status_idx").on(table.createdBy, table.status),
    index("btapAttachmentsFile_status_expiresAt_idx").on(table.status, table.expiresAt),
    index("btapAttachmentsFile_status_uploadClosesAt_idx").on(table.status, table.uploadClosesAt)
  ]
)

export const btapAttachmentsAttachment = sqliteTable(
  "btap_attachments_attachment",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id").notNull(),
    orgId: text("org_id").default("").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    position: integer("position").default(0).notNull(),
    slot: integer("slot").default(0).notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_attachments_attachment_file_id_fk",
      columns: [table.fileId],
      foreignColumns: [btapAttachmentsFile.id]
    }).onDelete("cascade"),
    uniqueIndex("btapAttachmentsAttachment_subjectType_subjectId_o_ac0db685_uidx").on(
      table.subjectType,
      table.subjectId,
      table.orgId,
      table.fileId
    ),
    uniqueIndex("btapAttachmentsAttachment_subjectType_subjectId_orgId_slot_uidx").on(
      table.subjectType,
      table.subjectId,
      table.orgId,
      table.slot
    ),
    index("btapAttachmentsAttachment_fileId_idx").on(table.fileId),
    index("btapAttachmentsAttachment_createdBy_idx").on(table.createdBy)
  ]
)

export const btapAttachmentsRemoval = sqliteTable(
  "btap_attachments_removal",
  {
    id: text("id").primaryKey(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("btapAttachmentsRemoval_createdAt_idx").on(table.createdAt)]
)

export const btapAttachmentsMove = sqliteTable(
  "btap_attachments_move",
  {
    id: text("id").primaryKey(),
    toOrgId: text("to_org_id").default("").notNull(),
    deleted: integer("deleted", { mode: "boolean" }).default(false).notNull(),
    claim: text("claim").notNull(),
    heldAt: integer("held_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("btapAttachmentsMove_heldAt_idx").on(table.heldAt)]
)

export const btapEvent = sqliteTable(
  "btap_event",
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
    retryFor: text("retry_for", { mode: "json" }),
    lastError: text("last_error")
  },
  (table) => [index("btapEvent_availableAt_idx").on(table.availableAt)]
)

export const btapCommentsThreadRelations = relations(btapCommentsThread, ({ many }) => ({
  btapCommentsComments: many(btapCommentsComment)
}))

export const btapCommentsCommentRelations = relations(btapCommentsComment, ({ one }) => ({
  btapCommentsThread: one(btapCommentsThread, {
    fields: [btapCommentsComment.threadId],
    references: [btapCommentsThread.id]
  })
}))

export const btapShortLinksLinkRelations = relations(btapShortLinksLink, ({ many }) => ({
  btapShortLinksClicks: many(btapShortLinksClick)
}))

export const btapShortLinksClickRelations = relations(btapShortLinksClick, ({ one }) => ({
  btapShortLinksLink: one(btapShortLinksLink, {
    fields: [btapShortLinksClick.linkId],
    references: [btapShortLinksLink.id]
  })
}))

export const btapAttachmentsFileRelations = relations(btapAttachmentsFile, ({ many }) => ({
  btapAttachmentsAttachments: many(btapAttachmentsAttachment)
}))

export const btapAttachmentsAttachmentRelations = relations(btapAttachmentsAttachment, ({ one }) => ({
  btapAttachmentsFile: one(btapAttachmentsFile, {
    fields: [btapAttachmentsAttachment.fileId],
    references: [btapAttachmentsFile.id]
  })
}))
