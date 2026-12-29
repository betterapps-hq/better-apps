import { relations } from "drizzle-orm"
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core"

export const note = sqliteTable(
  "note",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    text: text("text").notNull(),
    authorId: text("author_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("note_orgId_createdAt_idx").on(table.orgId, table.createdAt)]
)

export const commentThread = sqliteTable(
  "comment_thread",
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
    index("comment_thread_by_activity").on(table.subjectType, table.subjectId, table.orgId, table.lastActivityAt),
    index("comment_thread_by_creation").on(table.subjectType, table.subjectId, table.orgId, table.createdAt)
  ]
)

export const comment = sqliteTable(
  "comment",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => commentThread.id, { onDelete: "cascade" }),
    orgId: text("org_id").default("").notNull(),
    authorType: text("author_type", {
      enum: ["user", "external", "guest", "system"]
    }).notNull(),
    authorId: text("author_id").notNull(),
    authorName: text("author_name"),
    format: text("format").default("text").notNull(),
    body: text("body", { mode: "json" }),
    bodyText: text("body_text").default("").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    editedAt: integer("edited_at", { mode: "timestamp_ms" }),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    metadata: text("metadata", { mode: "json" })
  },
  (table) => [
    index("comment_by_thread").on(table.threadId, table.createdAt),
    index("comment_by_author").on(table.authorType, table.authorId)
  ]
)

export const reaction = sqliteTable(
  "reaction",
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
    uniqueIndex("reaction_by_user").on(table.subjectType, table.subjectId, table.orgId, table.userId, table.emoji),
    uniqueIndex("reaction_slot").on(table.subjectType, table.subjectId, table.orgId, table.userId, table.slot),
    index("reaction_by_emoji").on(table.subjectType, table.subjectId, table.orgId, table.emoji, table.createdAt),
    index("reaction_of_user").on(table.userId)
  ]
)

export const reactionRemoval = sqliteTable(
  "reaction_removal",
  {
    id: text("id").primaryKey(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("reaction_removal_by_time").on(table.createdAt)]
)

export const reactionMove = sqliteTable(
  "reaction_move",
  {
    id: text("id").primaryKey(),
    toOrgId: text("to_org_id").default("").notNull(),
    deleted: integer("deleted", { mode: "boolean" }).default(false).notNull(),
    claim: text("claim").notNull(),
    heldAt: integer("held_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("reaction_move_by_time").on(table.heldAt)]
)

export const workflow = sqliteTable(
  "workflow",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").default("").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    subjectTypes: text("subject_types", { mode: "json" }).notNull(),
    definition: text("definition", { mode: "json" }).notNull(),
    enabled: integer("enabled", { mode: "boolean" }).default(true).notNull(),
    version: integer("version").notNull()
  },
  (table) => [uniqueIndex("workflow_by_key").on(table.orgId, table.key)]
)

export const workflowRun = sqliteTable(
  "workflow_run",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").default("").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    spot: text("spot").default("").notNull(),
    anchorKind: text("anchor_kind"),
    anchor: text("anchor", { mode: "json" }),
    anchorVersion: text("anchor_version"),
    flow: text("flow").notNull(),
    flowVersion: integer("flow_version"),
    definition: text("definition", { mode: "json" }).notNull(),
    state: text("state", {
      enum: ["running", "approved", "rejected", "cancelled", "lapsed"]
    })
      .default("running")
      .notNull(),
    stepId: text("step_id"),
    blocked: integer("blocked", { mode: "boolean" }).default(false).notNull(),
    blockedBy: text("blocked_by", { mode: "json" }),
    version: text("version"),
    title: text("title"),
    data: text("data", { mode: "json" }),
    givenData: text("given_data", { mode: "json" }),
    approvers: text("approvers", { mode: "json" }).notNull(),
    batch: text("batch"),
    starterUserId: text("starter_user_id"),
    starterPersonId: text("starter_person_id"),
    starterName: text("starter_name"),
    starterEmail: text("starter_email"),
    starterLeft: integer("starter_left", { mode: "boolean" }).default(false).notNull(),
    removals: integer("removals").default(0).notNull(),
    activeKey: text("active_key").unique(),
    latestKey: text("latest_key").unique(),
    number: integer("number").notNull(),
    lastNumber: integer("last_number").notNull(),
    progress: text("progress", { mode: "json" }).notNull(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
    validUntil: integer("valid_until", { mode: "timestamp_ms" })
  },
  (table) => [
    index("workflow_run_by_record").on(table.subjectType, table.subjectId, table.flow, table.number),
    index("workflow_run_by_org").on(table.orgId, table.state, table.blocked, table.startedAt)
  ]
)

export const workflowStep = sqliteTable(
  "workflow_step",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => workflowRun.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    number: integer("number").notNull(),
    state: text("state", {
      enum: ["open", "approved", "rejected", "changesRequested", "overdue", "passedOver", "cancelled"]
    }).notNull(),
    asked: text("asked", { mode: "json" }).notNull(),
    ledTo: text("led_to"),
    responseId: text("response_id"),
    votes: text("votes", { mode: "json" }),
    dueAt: integer("due_at", { mode: "timestamp_ms" }),
    openedAt: integer("opened_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" })
  },
  (table) => [uniqueIndex("workflow_step_by_number").on(table.runId, table.number)]
)

export const workflowAssignment = sqliteTable(
  "workflow_assignment",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => workflowRun.id, { onDelete: "cascade" }),
    stepId: text("step_id")
      .notNull()
      .references(() => workflowStep.id, { onDelete: "cascade" }),
    orgId: text("org_id").default("").notNull(),
    requirement: text("requirement").notNull(),
    userId: text("user_id"),
    role: text("role"),
    personId: text("person_id"),
    personName: text("person_name"),
    personEmail: text("person_email"),
    check: text("check"),
    code: text("code").unique(),
    open: integer("open", { mode: "boolean" }).default(true).notNull(),
    dueBy: integer("due_by", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    index("workflow_assignment_by_step").on(table.stepId),
    index("workflow_assignment_by_run").on(table.runId),
    index("workflow_assignment_by_user").on(table.userId, table.open, table.dueBy),
    index("workflow_assignment_by_person").on(table.personId, table.open, table.dueBy),
    index("workflow_assignment_by_role").on(table.orgId, table.role, table.open, table.dueBy),
    index("workflow_assignment_by_check").on(table.check, table.open, table.dueBy)
  ]
)

export const workflowResponse = sqliteTable(
  "workflow_response",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => workflowRun.id, { onDelete: "cascade" }),
    stepId: text("step_id")
      .notNull()
      .references(() => workflowStep.id, { onDelete: "cascade" }),
    orgId: text("org_id").default("").notNull(),
    userId: text("user_id"),
    personId: text("person_id"),
    personName: text("person_name"),
    personEmail: text("person_email"),
    check: text("check"),
    decision: text("decision", {
      enum: ["approve", "reject", "changes", "abstain"]
    }).notNull(),
    note: text("note"),
    data: text("data", { mode: "json" }),
    private: integer("private", { mode: "boolean" }).default(false).notNull(),
    sentHash: text("sent_hash"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    retractedAt: integer("retracted_at", { mode: "timestamp_ms" })
  },
  (table) => [
    index("workflow_response_by_run").on(table.runId),
    index("workflow_response_by_user").on(table.userId),
    index("workflow_response_by_person").on(table.personId)
  ]
)

export const workflowLog = sqliteTable(
  "workflow_log",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => workflowRun.id, { onDelete: "cascade" }),
    orgId: text("org_id").default("").notNull(),
    number: integer("number").notNull(),
    type: text("type").notNull(),
    stepId: text("step_id"),
    responseId: text("response_id"),
    userId: text("user_id"),
    personId: text("person_id"),
    personName: text("person_name"),
    aboutUserId: text("about_user_id"),
    aboutPersonId: text("about_person_id"),
    aboutName: text("about_name"),
    details: text("details", { mode: "json" }).notNull(),
    private: integer("private", { mode: "boolean" }).default(false).notNull(),
    eventId: text("event_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    uniqueIndex("workflow_log_by_number").on(table.runId, table.number),
    index("workflow_log_by_org").on(table.orgId, table.createdAt)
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

export const webhookDestination = sqliteTable(
  "webhook_destination",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id"),
    allOrgs: integer("all_orgs", { mode: "boolean" }).default(false).notNull(),
    url: text("url"),
    queue: text("queue", { mode: "json" }),
    encryptedCredentials: text("encrypted_credentials"),
    description: text("description"),
    metadata: text("metadata", { mode: "json" }),
    status: text("status").notNull(),
    statusReason: text("status_reason"),
    failingSince: integer("failing_since", { mode: "timestamp_ms" }),
    warnedAt: integer("warned_at", { mode: "timestamp_ms" }),
    nextSendTime: integer("next_send_time", { mode: "timestamp_ms" }),
    createdBy: text("created_by"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    removedAt: integer("removed_at", { mode: "timestamp_ms" })
  },
  (table) => [
    index("webhookDestination_orgId_createdAt_idx").on(table.orgId, table.createdAt),
    index("webhookDestination_nextSendTime_idx").on(table.nextSendTime)
  ]
)

export const webhookSubscription = sqliteTable(
  "webhook_subscription",
  {
    id: text("id").primaryKey(),
    destinationId: text("destination_id")
      .notNull()
      .references(() => webhookDestination.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull()
  },
  (table) => [uniqueIndex("webhookSubscription_destinationId_eventType_uidx").on(table.destinationId, table.eventType)]
)

export const webhookSecret = sqliteTable(
  "webhook_secret",
  {
    id: text("id").primaryKey(),
    destinationId: text("destination_id").references(() => webhookDestination.id, { onDelete: "cascade" }),
    connectionId: text("connection_id").references(() => webhookConnection.id, {
      onDelete: "cascade"
    }),
    encryptedSecret: text("encrypted_secret").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" })
  },
  (table) => [
    index("webhookSecret_destinationId_idx").on(table.destinationId),
    index("webhookSecret_connectionId_idx").on(table.connectionId)
  ]
)

export const webhookEvent = sqliteTable(
  "webhook_event",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    orgId: text("org_id"),
    author: text("author", { mode: "json" }),
    data: text("data", { mode: "json" }),
    isTest: integer("is_test", { mode: "boolean" }).default(false).notNull(),
    timestamp: integer("timestamp", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("webhookEvent_createdAt_idx").on(table.createdAt), index("webhookEvent_orgId_idx").on(table.orgId)]
)

export const webhookEventSubject = sqliteTable(
  "webhook_event_subject",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => webhookEvent.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    index("webhookEventSubject_subjectId_subjectType_createdAt_idx").on(
      table.subjectId,
      table.subjectType,
      table.createdAt
    ),
    index("webhookEventSubject_eventId_idx").on(table.eventId)
  ]
)

export const webhookDelivery = sqliteTable(
  "webhook_delivery",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => webhookEvent.id, { onDelete: "cascade" }),
    destinationId: text("destination_id")
      .notNull()
      .references(() => webhookDestination.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    nextAttemptTime: integer("next_attempt_time", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    uniqueIndex("webhookDelivery_eventId_destinationId_uidx").on(table.eventId, table.destinationId),
    index("webhookDelivery_destinationId_nextAttemptTime_idx").on(table.destinationId, table.nextAttemptTime),
    index("webhookDelivery_destinationId_createdAt_idx").on(table.destinationId, table.createdAt),
    index("webhookDelivery_destinationId_status_createdAt_idx").on(table.destinationId, table.status, table.createdAt)
  ]
)

export const webhookAttempt = sqliteTable(
  "webhook_attempt",
  {
    id: text("id").primaryKey(),
    deliveryId: text("delivery_id")
      .notNull()
      .references(() => webhookDelivery.id, { onDelete: "cascade" }),
    isManual: integer("is_manual", { mode: "boolean" }).default(false).notNull(),
    startTime: integer("start_time", { mode: "timestamp_ms" }).notNull(),
    durationMs: integer("duration_ms").notNull(),
    statusCode: integer("status_code"),
    error: text("error"),
    responseBody: text("response_body")
  },
  (table) => [index("webhookAttempt_deliveryId_startTime_idx").on(table.deliveryId, table.startTime)]
)

export const webhookConnection = sqliteTable(
  "webhook_connection",
  {
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    orgId: text("org_id"),
    description: text("description"),
    lastReceivedAt: integer("last_received_at", { mode: "timestamp_ms" }),
    lastRefusedAt: integer("last_refused_at", { mode: "timestamp_ms" }),
    lastRefusal: text("last_refusal"),
    limitedUntil: integer("limited_until", { mode: "timestamp_ms" }),
    createdBy: text("created_by"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    removedAt: integer("removed_at", { mode: "timestamp_ms" })
  },
  (table) => [
    index("webhookConnection_orgId_createdAt_idx").on(table.orgId, table.createdAt),
    index("webhookConnection_removedAt_idx").on(table.removedAt)
  ]
)

export const webhookReceivedEvent = sqliteTable(
  "webhook_received_event",
  {
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    connectionId: text("connection_id").references(() => webhookConnection.id, {
      onDelete: "cascade"
    }),
    externalId: text("external_id").notNull(),
    type: text("type").notNull(),
    orgId: text("org_id"),
    payload: text("payload", { mode: "json" }),
    headers: text("headers", { mode: "json" }).notNull(),
    status: text("status").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    nextAttemptTime: integer("next_attempt_time", { mode: "timestamp_ms" }),
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    handledAt: integer("handled_at", { mode: "timestamp_ms" })
  },
  (table) => [
    index("webhookReceivedEvent_source_nextAttemptTime_orgId_idx").on(table.source, table.nextAttemptTime, table.orgId),
    index("webhookReceivedEvent_source_createdAt_idx").on(table.source, table.createdAt),
    index("webhookReceivedEvent_source_status_createdAt_idx").on(table.source, table.status, table.createdAt),
    index("webhookReceivedEvent_connectionId_createdAt_idx").on(table.connectionId, table.createdAt),
    index("webhookReceivedEvent_connectionId_status_createdAt_idx").on(
      table.connectionId,
      table.status,
      table.createdAt
    ),
    index("webhookReceivedEvent_createdAt_idx").on(table.createdAt),
    index("webhookReceivedEvent_orgId_idx").on(table.orgId)
  ]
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

export const commentThreadRelations = relations(commentThread, ({ many }) => ({
  comments: many(comment)
}))

export const commentRelations = relations(comment, ({ one }) => ({
  commentThread: one(commentThread, {
    fields: [comment.threadId],
    references: [commentThread.id]
  })
}))

export const workflowRunRelations = relations(workflowRun, ({ many }) => ({
  workflowSteps: many(workflowStep),
  workflowAssignments: many(workflowAssignment),
  workflowResponses: many(workflowResponse),
  workflowLogs: many(workflowLog)
}))

export const workflowStepRelations = relations(workflowStep, ({ one, many }) => ({
  workflowRun: one(workflowRun, {
    fields: [workflowStep.runId],
    references: [workflowRun.id]
  }),
  workflowAssignments: many(workflowAssignment),
  workflowResponses: many(workflowResponse)
}))

export const workflowAssignmentRelations = relations(workflowAssignment, ({ one }) => ({
  workflowRun: one(workflowRun, {
    fields: [workflowAssignment.runId],
    references: [workflowRun.id]
  }),
  workflowStep: one(workflowStep, {
    fields: [workflowAssignment.stepId],
    references: [workflowStep.id]
  })
}))

export const workflowResponseRelations = relations(workflowResponse, ({ one }) => ({
  workflowRun: one(workflowRun, {
    fields: [workflowResponse.runId],
    references: [workflowRun.id]
  }),
  workflowStep: one(workflowStep, {
    fields: [workflowResponse.stepId],
    references: [workflowStep.id]
  })
}))

export const workflowLogRelations = relations(workflowLog, ({ one }) => ({
  workflowRun: one(workflowRun, {
    fields: [workflowLog.runId],
    references: [workflowRun.id]
  })
}))

export const shortLinkRelations = relations(shortLink, ({ many }) => ({
  shortLinkClicks: many(shortLinkClick)
}))

export const shortLinkClickRelations = relations(shortLinkClick, ({ one }) => ({
  shortLink: one(shortLink, {
    fields: [shortLinkClick.linkId],
    references: [shortLink.id]
  })
}))

export const webhookDestinationRelations = relations(webhookDestination, ({ many }) => ({
  webhookSubscriptions: many(webhookSubscription),
  webhookSecrets: many(webhookSecret),
  webhookDeliverys: many(webhookDelivery)
}))

export const webhookSubscriptionRelations = relations(webhookSubscription, ({ one }) => ({
  webhookDestination: one(webhookDestination, {
    fields: [webhookSubscription.destinationId],
    references: [webhookDestination.id]
  })
}))

export const webhookSecretRelations = relations(webhookSecret, ({ one }) => ({
  webhookDestination: one(webhookDestination, {
    fields: [webhookSecret.destinationId],
    references: [webhookDestination.id]
  }),
  webhookConnection: one(webhookConnection, {
    fields: [webhookSecret.connectionId],
    references: [webhookConnection.id]
  })
}))

export const webhookEventRelations = relations(webhookEvent, ({ many }) => ({
  webhookEventSubjects: many(webhookEventSubject),
  webhookDeliverys: many(webhookDelivery)
}))

export const webhookEventSubjectRelations = relations(webhookEventSubject, ({ one }) => ({
  webhookEvent: one(webhookEvent, {
    fields: [webhookEventSubject.eventId],
    references: [webhookEvent.id]
  })
}))

export const webhookDeliveryRelations = relations(webhookDelivery, ({ one, many }) => ({
  webhookEvent: one(webhookEvent, {
    fields: [webhookDelivery.eventId],
    references: [webhookEvent.id]
  }),
  webhookDestination: one(webhookDestination, {
    fields: [webhookDelivery.destinationId],
    references: [webhookDestination.id]
  }),
  webhookAttempts: many(webhookAttempt)
}))

export const webhookAttemptRelations = relations(webhookAttempt, ({ one }) => ({
  webhookDelivery: one(webhookDelivery, {
    fields: [webhookAttempt.deliveryId],
    references: [webhookDelivery.id]
  })
}))

export const webhookConnectionRelations = relations(webhookConnection, ({ many }) => ({
  webhookSecrets: many(webhookSecret),
  webhookReceivedEvents: many(webhookReceivedEvent)
}))

export const webhookReceivedEventRelations = relations(webhookReceivedEvent, ({ one }) => ({
  webhookConnection: one(webhookConnection, {
    fields: [webhookReceivedEvent.connectionId],
    references: [webhookConnection.id]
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
