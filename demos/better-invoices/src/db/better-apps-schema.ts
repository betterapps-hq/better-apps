import { relations } from "drizzle-orm"
import { foreignKey, sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core"

export const btapNotesNote = sqliteTable(
  "btap_notes_note",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    text: text("text").notNull(),
    authorId: text("author_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("btapNotesNote_orgId_createdAt_idx").on(table.orgId, table.createdAt)]
)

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

export const btapWorkflowsFlow = sqliteTable(
  "btap_workflows_flow",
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
  (table) => [uniqueIndex("btapWorkflowsFlow_orgId_key_uidx").on(table.orgId, table.key)]
)

export const btapWorkflowsRun = sqliteTable(
  "btap_workflows_run",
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
    index("btapWorkflowsRun_subjectType_subjectId_flow_number_idx").on(
      table.subjectType,
      table.subjectId,
      table.flow,
      table.number
    ),
    index("btapWorkflowsRun_orgId_state_blocked_startedAt_idx").on(
      table.orgId,
      table.state,
      table.blocked,
      table.startedAt
    )
  ]
)

export const btapWorkflowsStep = sqliteTable(
  "btap_workflows_step",
  {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull(),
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
  (table) => [
    foreignKey({
      name: "btap_workflows_step_run_id_fk",
      columns: [table.runId],
      foreignColumns: [btapWorkflowsRun.id]
    }).onDelete("cascade"),
    uniqueIndex("btapWorkflowsStep_runId_number_uidx").on(table.runId, table.number)
  ]
)

export const btapWorkflowsAssignment = sqliteTable(
  "btap_workflows_assignment",
  {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull(),
    stepId: text("step_id").notNull(),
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
    foreignKey({
      name: "btap_workflows_assignment_run_id_fk",
      columns: [table.runId],
      foreignColumns: [btapWorkflowsRun.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_workflows_assignment_step_id_fk",
      columns: [table.stepId],
      foreignColumns: [btapWorkflowsStep.id]
    }).onDelete("cascade"),
    index("btapWorkflowsAssignment_stepId_idx").on(table.stepId),
    index("btapWorkflowsAssignment_runId_idx").on(table.runId),
    index("btapWorkflowsAssignment_userId_open_dueBy_idx").on(table.userId, table.open, table.dueBy),
    index("btapWorkflowsAssignment_personId_open_dueBy_idx").on(table.personId, table.open, table.dueBy),
    index("btapWorkflowsAssignment_orgId_role_open_dueBy_idx").on(table.orgId, table.role, table.open, table.dueBy),
    index("btapWorkflowsAssignment_check_open_dueBy_idx").on(table.check, table.open, table.dueBy)
  ]
)

export const btapWorkflowsResponse = sqliteTable(
  "btap_workflows_response",
  {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull(),
    stepId: text("step_id").notNull(),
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
    foreignKey({
      name: "btap_workflows_response_run_id_fk",
      columns: [table.runId],
      foreignColumns: [btapWorkflowsRun.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_workflows_response_step_id_fk",
      columns: [table.stepId],
      foreignColumns: [btapWorkflowsStep.id]
    }).onDelete("cascade"),
    index("btapWorkflowsResponse_runId_idx").on(table.runId),
    index("btapWorkflowsResponse_userId_idx").on(table.userId),
    index("btapWorkflowsResponse_personId_idx").on(table.personId)
  ]
)

export const btapWorkflowsLog = sqliteTable(
  "btap_workflows_log",
  {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull(),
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
    foreignKey({
      name: "btap_workflows_log_run_id_fk",
      columns: [table.runId],
      foreignColumns: [btapWorkflowsRun.id]
    }).onDelete("cascade"),
    uniqueIndex("btapWorkflowsLog_runId_number_uidx").on(table.runId, table.number),
    index("btapWorkflowsLog_orgId_createdAt_idx").on(table.orgId, table.createdAt)
  ]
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

export const btapDomainsDomain = sqliteTable(
  "btap_domains_domain",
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
    index("btapDomainsDomain_orgId_createdAt_idx").on(table.orgId, table.createdAt),
    uniqueIndex("btapDomainsDomain_orgId_hostname_uidx").on(table.orgId, table.hostname),
    uniqueIndex("btapDomainsDomain_orgId_slot_uidx").on(table.orgId, table.slot),
    uniqueIndex("btapDomainsDomain_orgId_kind_kindSlot_uidx").on(table.orgId, table.kind, table.kindSlot)
  ]
)

export const btapWebhooksDestination = sqliteTable(
  "btap_webhooks_destination",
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
    index("btapWebhooksDestination_orgId_createdAt_idx").on(table.orgId, table.createdAt),
    index("btapWebhooksDestination_nextSendTime_idx").on(table.nextSendTime)
  ]
)

export const btapWebhooksSubscription = sqliteTable(
  "btap_webhooks_subscription",
  {
    id: text("id").primaryKey(),
    destinationId: text("destination_id").notNull(),
    eventType: text("event_type").notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_webhooks_subscription_destination_id_fk",
      columns: [table.destinationId],
      foreignColumns: [btapWebhooksDestination.id]
    }).onDelete("cascade"),
    uniqueIndex("btapWebhooksSubscription_destinationId_eventType_uidx").on(table.destinationId, table.eventType)
  ]
)

export const btapWebhooksSecret = sqliteTable(
  "btap_webhooks_secret",
  {
    id: text("id").primaryKey(),
    destinationId: text("destination_id"),
    connectionId: text("connection_id"),
    encryptedSecret: text("encrypted_secret").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" })
  },
  (table) => [
    foreignKey({
      name: "btap_webhooks_secret_destination_id_fk",
      columns: [table.destinationId],
      foreignColumns: [btapWebhooksDestination.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_webhooks_secret_connection_id_fk",
      columns: [table.connectionId],
      foreignColumns: [btapWebhooksConnection.id]
    }).onDelete("cascade"),
    index("btapWebhooksSecret_destinationId_idx").on(table.destinationId),
    index("btapWebhooksSecret_connectionId_idx").on(table.connectionId)
  ]
)

export const btapWebhooksEvent = sqliteTable(
  "btap_webhooks_event",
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
  (table) => [
    index("btapWebhooksEvent_createdAt_idx").on(table.createdAt),
    index("btapWebhooksEvent_orgId_idx").on(table.orgId)
  ]
)

export const btapWebhooksEventSubject = sqliteTable(
  "btap_webhooks_event_subject",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_webhooks_event_subject_event_id_fk",
      columns: [table.eventId],
      foreignColumns: [btapWebhooksEvent.id]
    }).onDelete("cascade"),
    index("btapWebhooksEventSubject_subjectId_subjectType_createdAt_idx").on(
      table.subjectId,
      table.subjectType,
      table.createdAt
    ),
    index("btapWebhooksEventSubject_eventId_idx").on(table.eventId)
  ]
)

export const btapWebhooksDelivery = sqliteTable(
  "btap_webhooks_delivery",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id").notNull(),
    destinationId: text("destination_id").notNull(),
    status: text("status").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    nextAttemptTime: integer("next_attempt_time", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_webhooks_delivery_event_id_fk",
      columns: [table.eventId],
      foreignColumns: [btapWebhooksEvent.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_webhooks_delivery_destination_id_fk",
      columns: [table.destinationId],
      foreignColumns: [btapWebhooksDestination.id]
    }).onDelete("cascade"),
    uniqueIndex("btapWebhooksDelivery_eventId_destinationId_uidx").on(table.eventId, table.destinationId),
    index("btapWebhooksDelivery_destinationId_nextAttemptTime_idx").on(table.destinationId, table.nextAttemptTime),
    index("btapWebhooksDelivery_destinationId_createdAt_idx").on(table.destinationId, table.createdAt),
    index("btapWebhooksDelivery_destinationId_status_createdAt_idx").on(
      table.destinationId,
      table.status,
      table.createdAt
    )
  ]
)

export const btapWebhooksAttempt = sqliteTable(
  "btap_webhooks_attempt",
  {
    id: text("id").primaryKey(),
    deliveryId: text("delivery_id").notNull(),
    isManual: integer("is_manual", { mode: "boolean" }).default(false).notNull(),
    startTime: integer("start_time", { mode: "timestamp_ms" }).notNull(),
    durationMs: integer("duration_ms").notNull(),
    statusCode: integer("status_code"),
    error: text("error"),
    responseBody: text("response_body")
  },
  (table) => [
    foreignKey({
      name: "btap_webhooks_attempt_delivery_id_fk",
      columns: [table.deliveryId],
      foreignColumns: [btapWebhooksDelivery.id]
    }).onDelete("cascade"),
    index("btapWebhooksAttempt_deliveryId_startTime_idx").on(table.deliveryId, table.startTime)
  ]
)

export const btapWebhooksConnection = sqliteTable(
  "btap_webhooks_connection",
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
    index("btapWebhooksConnection_orgId_createdAt_idx").on(table.orgId, table.createdAt),
    index("btapWebhooksConnection_removedAt_idx").on(table.removedAt)
  ]
)

export const btapWebhooksReceivedEvent = sqliteTable(
  "btap_webhooks_received_event",
  {
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    connectionId: text("connection_id"),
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
    foreignKey({
      name: "btap_webhooks_received_event_connection_id_fk",
      columns: [table.connectionId],
      foreignColumns: [btapWebhooksConnection.id]
    }).onDelete("cascade"),
    index("btapWebhooksReceivedEvent_source_nextAttemptTime_orgId_idx").on(
      table.source,
      table.nextAttemptTime,
      table.orgId
    ),
    index("btapWebhooksReceivedEvent_source_createdAt_idx").on(table.source, table.createdAt),
    index("btapWebhooksReceivedEvent_source_status_createdAt_idx").on(table.source, table.status, table.createdAt),
    index("btapWebhooksReceivedEvent_connectionId_createdAt_idx").on(table.connectionId, table.createdAt),
    index("btapWebhooksReceivedEvent_connectionId_status_createdAt_idx").on(
      table.connectionId,
      table.status,
      table.createdAt
    ),
    index("btapWebhooksReceivedEvent_createdAt_idx").on(table.createdAt),
    index("btapWebhooksReceivedEvent_orgId_idx").on(table.orgId)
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

export const btapWorkflowsRunRelations = relations(btapWorkflowsRun, ({ many }) => ({
  btapWorkflowsSteps: many(btapWorkflowsStep),
  btapWorkflowsAssignments: many(btapWorkflowsAssignment),
  btapWorkflowsResponses: many(btapWorkflowsResponse),
  btapWorkflowsLogs: many(btapWorkflowsLog)
}))

export const btapWorkflowsStepRelations = relations(btapWorkflowsStep, ({ one, many }) => ({
  btapWorkflowsRun: one(btapWorkflowsRun, {
    fields: [btapWorkflowsStep.runId],
    references: [btapWorkflowsRun.id]
  }),
  btapWorkflowsAssignments: many(btapWorkflowsAssignment),
  btapWorkflowsResponses: many(btapWorkflowsResponse)
}))

export const btapWorkflowsAssignmentRelations = relations(btapWorkflowsAssignment, ({ one }) => ({
  btapWorkflowsRun: one(btapWorkflowsRun, {
    fields: [btapWorkflowsAssignment.runId],
    references: [btapWorkflowsRun.id]
  }),
  btapWorkflowsStep: one(btapWorkflowsStep, {
    fields: [btapWorkflowsAssignment.stepId],
    references: [btapWorkflowsStep.id]
  })
}))

export const btapWorkflowsResponseRelations = relations(btapWorkflowsResponse, ({ one }) => ({
  btapWorkflowsRun: one(btapWorkflowsRun, {
    fields: [btapWorkflowsResponse.runId],
    references: [btapWorkflowsRun.id]
  }),
  btapWorkflowsStep: one(btapWorkflowsStep, {
    fields: [btapWorkflowsResponse.stepId],
    references: [btapWorkflowsStep.id]
  })
}))

export const btapWorkflowsLogRelations = relations(btapWorkflowsLog, ({ one }) => ({
  btapWorkflowsRun: one(btapWorkflowsRun, {
    fields: [btapWorkflowsLog.runId],
    references: [btapWorkflowsRun.id]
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

export const btapWebhooksDestinationRelations = relations(btapWebhooksDestination, ({ many }) => ({
  btapWebhooksSubscriptions: many(btapWebhooksSubscription),
  btapWebhooksSecrets: many(btapWebhooksSecret),
  btapWebhooksDeliverys: many(btapWebhooksDelivery)
}))

export const btapWebhooksSubscriptionRelations = relations(btapWebhooksSubscription, ({ one }) => ({
  btapWebhooksDestination: one(btapWebhooksDestination, {
    fields: [btapWebhooksSubscription.destinationId],
    references: [btapWebhooksDestination.id]
  })
}))

export const btapWebhooksSecretRelations = relations(btapWebhooksSecret, ({ one }) => ({
  btapWebhooksDestination: one(btapWebhooksDestination, {
    fields: [btapWebhooksSecret.destinationId],
    references: [btapWebhooksDestination.id]
  }),
  btapWebhooksConnection: one(btapWebhooksConnection, {
    fields: [btapWebhooksSecret.connectionId],
    references: [btapWebhooksConnection.id]
  })
}))

export const btapWebhooksEventRelations = relations(btapWebhooksEvent, ({ many }) => ({
  btapWebhooksEventSubjects: many(btapWebhooksEventSubject),
  btapWebhooksDeliverys: many(btapWebhooksDelivery)
}))

export const btapWebhooksEventSubjectRelations = relations(btapWebhooksEventSubject, ({ one }) => ({
  btapWebhooksEvent: one(btapWebhooksEvent, {
    fields: [btapWebhooksEventSubject.eventId],
    references: [btapWebhooksEvent.id]
  })
}))

export const btapWebhooksDeliveryRelations = relations(btapWebhooksDelivery, ({ one, many }) => ({
  btapWebhooksEvent: one(btapWebhooksEvent, {
    fields: [btapWebhooksDelivery.eventId],
    references: [btapWebhooksEvent.id]
  }),
  btapWebhooksDestination: one(btapWebhooksDestination, {
    fields: [btapWebhooksDelivery.destinationId],
    references: [btapWebhooksDestination.id]
  }),
  btapWebhooksAttempts: many(btapWebhooksAttempt)
}))

export const btapWebhooksAttemptRelations = relations(btapWebhooksAttempt, ({ one }) => ({
  btapWebhooksDelivery: one(btapWebhooksDelivery, {
    fields: [btapWebhooksAttempt.deliveryId],
    references: [btapWebhooksDelivery.id]
  })
}))

export const btapWebhooksConnectionRelations = relations(btapWebhooksConnection, ({ many }) => ({
  btapWebhooksSecrets: many(btapWebhooksSecret),
  btapWebhooksReceivedEvents: many(btapWebhooksReceivedEvent)
}))

export const btapWebhooksReceivedEventRelations = relations(btapWebhooksReceivedEvent, ({ one }) => ({
  btapWebhooksConnection: one(btapWebhooksConnection, {
    fields: [btapWebhooksReceivedEvent.connectionId],
    references: [btapWebhooksConnection.id]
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
