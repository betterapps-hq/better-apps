import { relations } from "drizzle-orm"
import { foreignKey, sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core"

export const btapSchedulingSchedule = sqliteTable(
  "btap_scheduling_schedule",
  {
    id: text("id").primaryKey(),
    userId: text("user_id"),
    orgId: text("org_id"),
    name: text("name").notNull(),
    timeZone: text("time_zone").notNull(),
    hours: text("hours", { mode: "json" }).notNull(),
    overrides: text("overrides", { mode: "json" }).notNull(),
    maxPerDay: integer("max_per_day"),
    defaultKey: text("default_key").unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    index("btapSchedulingSchedule_userId_idx").on(table.userId),
    index("btapSchedulingSchedule_orgId_idx").on(table.orgId)
  ]
)

export const btapSchedulingResource = sqliteTable(
  "btap_scheduling_resource",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    scheduleId: text("schedule_id"),
    lastNumber: integer("last_number").notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_resource_schedule_id_fk",
      columns: [table.scheduleId],
      foreignColumns: [btapSchedulingSchedule.id]
    }).onDelete("restrict"),
    index("btapSchedulingResource_orgId_idx").on(table.orgId),
    index("btapSchedulingResource_scheduleId_idx").on(table.scheduleId)
  ]
)

export const btapSchedulingEventType = sqliteTable(
  "btap_scheduling_event_type",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    title: text("title").notNull(),
    scheduleId: text("schedule_id"),
    settings: text("settings", { mode: "json" }).notNull(),
    metadata: text("metadata", { mode: "json" }),
    createdBy: text("created_by"),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    lastNumber: integer("last_number").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_type_schedule_id_fk",
      columns: [table.scheduleId],
      foreignColumns: [btapSchedulingSchedule.id]
    }).onDelete("restrict"),
    index("btapSchedulingEventType_orgId_createdAt_idx").on(table.orgId, table.createdAt),
    index("btapSchedulingEventType_scheduleId_idx").on(table.scheduleId)
  ]
)

export const btapSchedulingEventTypeHost = sqliteTable(
  "btap_scheduling_event_type_host",
  {
    id: text("id").primaryKey(),
    eventTypeId: text("event_type_id").notNull(),
    userId: text("user_id").notNull(),
    scheduleId: text("schedule_id"),
    isFixed: integer("is_fixed", { mode: "boolean" }).notNull(),
    group: text("group"),
    lastTurnAt: integer("last_turn_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_type_host_event_type_id_fk",
      columns: [table.eventTypeId],
      foreignColumns: [btapSchedulingEventType.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_scheduling_event_type_host_schedule_id_fk",
      columns: [table.scheduleId],
      foreignColumns: [btapSchedulingSchedule.id]
    }).onDelete("set null"),
    uniqueIndex("btapSchedulingEventTypeHost_eventTypeId_userId_uidx").on(table.eventTypeId, table.userId),
    index("btapSchedulingEventTypeHost_userId_idx").on(table.userId),
    index("btapSchedulingEventTypeHost_scheduleId_idx").on(table.scheduleId)
  ]
)

export const btapSchedulingEventTypeResource = sqliteTable(
  "btap_scheduling_event_type_resource",
  {
    id: text("id").primaryKey(),
    eventTypeId: text("event_type_id").notNull(),
    resourceId: text("resource_id").notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_type_resource_event_type_id_fk",
      columns: [table.eventTypeId],
      foreignColumns: [btapSchedulingEventType.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_scheduling_event_type_resource_resource_id_fk",
      columns: [table.resourceId],
      foreignColumns: [btapSchedulingResource.id]
    }).onDelete("restrict"),
    uniqueIndex("btapSchedulingEventTypeResource_eventTypeId_resourceId_uidx").on(table.eventTypeId, table.resourceId),
    index("btapSchedulingEventTypeResource_resourceId_idx").on(table.resourceId)
  ]
)

export const btapSchedulingEventSeries = sqliteTable(
  "btap_scheduling_event_series",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventTypeId: text("event_type_id"),
    status: text("status").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    startTime: text("start_time").notNull(),
    timeZone: text("time_zone").notNull(),
    recurrence: text("recurrence").notNull(),
    excludedDates: text("excluded_dates", { mode: "json" }),
    plannedUntil: text("planned_until").notNull(),
    bookedAsWhole: integer("booked_as_whole", { mode: "boolean" }).notNull(),
    settings: text("settings", { mode: "json" }).notNull(),
    metadata: text("metadata", { mode: "json" }),
    createdBy: text("created_by"),
    firstStartTime: integer("first_start_time", {
      mode: "timestamp_ms"
    }).notNull(),
    lastStartTime: integer("last_start_time", {
      mode: "timestamp_ms"
    }).notNull(),
    nextDueAt: integer("next_due_at", { mode: "timestamp_ms" }),
    lastNumber: integer("last_number").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_series_event_type_id_fk",
      columns: [table.eventTypeId],
      foreignColumns: [btapSchedulingEventType.id]
    }).onDelete("set null"),
    index("btapSchedulingEventSeries_orgId_lastStartTime_idx").on(table.orgId, table.lastStartTime),
    index("btapSchedulingEventSeries_eventTypeId_idx").on(table.eventTypeId)
  ]
)

export const btapSchedulingEventSeriesHost = sqliteTable(
  "btap_scheduling_event_series_host",
  {
    id: text("id").primaryKey(),
    seriesId: text("series_id").notNull(),
    userId: text("user_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_series_host_series_id_fk",
      columns: [table.seriesId],
      foreignColumns: [btapSchedulingEventSeries.id]
    }).onDelete("cascade"),
    uniqueIndex("btapSchedulingEventSeriesHost_seriesId_userId_uidx").on(table.seriesId, table.userId),
    index("btapSchedulingEventSeriesHost_userId_idx").on(table.userId)
  ]
)

export const btapSchedulingEventSeriesResource = sqliteTable(
  "btap_scheduling_event_series_resource",
  {
    id: text("id").primaryKey(),
    seriesId: text("series_id").notNull(),
    resourceId: text("resource_id").notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_series_resource_series_id_fk",
      columns: [table.seriesId],
      foreignColumns: [btapSchedulingEventSeries.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_scheduling_event_series_resource_resource_id_fk",
      columns: [table.resourceId],
      foreignColumns: [btapSchedulingResource.id]
    }).onDelete("cascade"),
    uniqueIndex("btapSchedulingEventSeriesResource_seriesId_resourceId_uidx").on(table.seriesId, table.resourceId),
    index("btapSchedulingEventSeriesResource_resourceId_idx").on(table.resourceId)
  ]
)

export const btapSchedulingEvent = sqliteTable(
  "btap_scheduling_event",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventTypeId: text("event_type_id"),
    seriesId: text("series_id"),
    position: integer("position"),
    originalStartTime: integer("original_start_time", { mode: "timestamp_ms" }),
    status: text("status").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    startTime: integer("start_time", { mode: "timestamp_ms" }).notNull(),
    endTime: integer("end_time", { mode: "timestamp_ms" }).notNull(),
    timeZone: text("time_zone").notNull(),
    settings: text("settings", { mode: "json" }).notNull(),
    metadata: text("metadata", { mode: "json" }),
    createdBy: text("created_by"),
    reason: text("reason"),
    endedBy: text("ended_by"),
    endedById: text("ended_by_id"),
    changedAlone: text("changed_alone", { mode: "json" }).notNull(),
    nextDueAt: integer("next_due_at", { mode: "timestamp_ms" }),
    lastNumber: integer("last_number").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_event_type_id_fk",
      columns: [table.eventTypeId],
      foreignColumns: [btapSchedulingEventType.id]
    }).onDelete("set null"),
    foreignKey({
      name: "btap_scheduling_event_series_id_fk",
      columns: [table.seriesId],
      foreignColumns: [btapSchedulingEventSeries.id]
    }).onDelete("set null"),
    index("btapSchedulingEvent_orgId_startTime_idx").on(table.orgId, table.startTime),
    index("btapSchedulingEvent_eventTypeId_startTime_idx").on(table.eventTypeId, table.startTime),
    index("btapSchedulingEvent_seriesId_startTime_idx").on(table.seriesId, table.startTime),
    uniqueIndex("btapSchedulingEvent_seriesId_position_uidx").on(table.seriesId, table.position)
  ]
)

export const btapSchedulingEventResource = sqliteTable(
  "btap_scheduling_event_resource",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id").notNull(),
    resourceId: text("resource_id").notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_resource_event_id_fk",
      columns: [table.eventId],
      foreignColumns: [btapSchedulingEvent.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_scheduling_event_resource_resource_id_fk",
      columns: [table.resourceId],
      foreignColumns: [btapSchedulingResource.id]
    }).onDelete("cascade"),
    uniqueIndex("btapSchedulingEventResource_eventId_resourceId_uidx").on(table.eventId, table.resourceId),
    index("btapSchedulingEventResource_resourceId_idx").on(table.resourceId)
  ]
)

export const btapSchedulingBooking = sqliteTable(
  "btap_scheduling_booking",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull().unique(),
    idempotencyKey: text("idempotency_key").unique(),
    userId: text("user_id"),
    name: text("name"),
    email: text("email"),
    timeZone: text("time_zone"),
    isInvited: integer("is_invited", { mode: "boolean" }).notNull(),
    additionalFields: text("additional_fields", { mode: "json" }),
    seriesId: text("series_id"),
    status: text("status"),
    waitNumber: integer("wait_number"),
    requestId: text("request_id"),
    answerBy: integer("answer_by", { mode: "timestamp_ms" }),
    reason: text("reason"),
    endedBy: text("ended_by"),
    endedById: text("ended_by_id"),
    lastNumber: integer("last_number").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_booking_series_id_fk",
      columns: [table.seriesId],
      foreignColumns: [btapSchedulingEventSeries.id]
    }).onDelete("cascade"),
    index("btapSchedulingBooking_userId_idx").on(table.userId),
    index("btapSchedulingBooking_email_idx").on(table.email),
    index("btapSchedulingBooking_seriesId_status_waitNumber_answerBy_idx").on(
      table.seriesId,
      table.status,
      table.waitNumber,
      table.answerBy
    )
  ]
)

export const btapSchedulingEventAttendee = sqliteTable(
  "btap_scheduling_event_attendee",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id"),
    bookingId: text("booking_id"),
    orgId: text("org_id").notNull(),
    startTime: integer("start_time", { mode: "timestamp_ms" }).notNull(),
    eventTypeId: text("event_type_id"),
    role: text("role").notNull(),
    status: text("status").notNull(),
    waitNumber: integer("wait_number"),
    userId: text("user_id"),
    email: text("email"),
    answer: text("answer"),
    comment: text("comment"),
    proposedStartTime: integer("proposed_start_time", { mode: "timestamp_ms" }),
    proposedEndTime: integer("proposed_end_time", { mode: "timestamp_ms" }),
    answeredAt: integer("answered_at", { mode: "timestamp_ms" }),
    requestId: text("request_id"),
    answerBy: integer("answer_by", { mode: "timestamp_ms" }),
    reason: text("reason"),
    endedBy: text("ended_by"),
    endedById: text("ended_by_id"),
    attended: integer("attended", { mode: "boolean" }),
    busyFrom: integer("busy_from", { mode: "timestamp_ms" }),
    busyTo: integer("busy_to", { mode: "timestamp_ms" }),
    busyNumber: integer("busy_number"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_attendee_event_id_fk",
      columns: [table.eventId],
      foreignColumns: [btapSchedulingEvent.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_scheduling_event_attendee_booking_id_fk",
      columns: [table.bookingId],
      foreignColumns: [btapSchedulingBooking.id]
    }).onDelete("cascade"),
    index("btapSchedulingEventAttendee_eventId_role_status_wa_29f1cb5d_idx").on(
      table.eventId,
      table.role,
      table.status,
      table.waitNumber,
      table.answerBy
    ),
    index("btapSchedulingEventAttendee_userId_startTime_idx").on(table.userId, table.startTime),
    index("btapSchedulingEventAttendee_email_startTime_idx").on(table.email, table.startTime),
    index("btapSchedulingEventAttendee_orgId_startTime_bookingId_idx").on(
      table.orgId,
      table.startTime,
      table.bookingId
    ),
    index("btapSchedulingEventAttendee_orgId_status_startTime_idx").on(table.orgId, table.status, table.startTime),
    index("btapSchedulingEventAttendee_bookingId_startTime_idx").on(table.bookingId, table.startTime),
    index("btapSchedulingEventAttendee_eventTypeId_startTime_idx").on(table.eventTypeId, table.startTime),
    index("btapSchedulingEventAttendee_eventTypeId_userId_createdAt_idx").on(
      table.eventTypeId,
      table.userId,
      table.createdAt
    ),
    uniqueIndex("btapSchedulingEventAttendee_userId_busyNumber_uidx").on(table.userId, table.busyNumber)
  ]
)

export const btapSchedulingEventLog = sqliteTable(
  "btap_scheduling_event_log",
  {
    id: text("id").primaryKey(),
    eventTypeId: text("event_type_id"),
    eventId: text("event_id"),
    seriesId: text("series_id"),
    bookingId: text("booking_id"),
    logKey: text("log_key").notNull().unique(),
    changedBy: text("changed_by").notNull(),
    userId: text("user_id"),
    type: text("type").notNull(),
    details: text("details", { mode: "json" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_scheduling_event_log_event_type_id_fk",
      columns: [table.eventTypeId],
      foreignColumns: [btapSchedulingEventType.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_scheduling_event_log_event_id_fk",
      columns: [table.eventId],
      foreignColumns: [btapSchedulingEvent.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_scheduling_event_log_series_id_fk",
      columns: [table.seriesId],
      foreignColumns: [btapSchedulingEventSeries.id]
    }).onDelete("cascade"),
    foreignKey({
      name: "btap_scheduling_event_log_booking_id_fk",
      columns: [table.bookingId],
      foreignColumns: [btapSchedulingBooking.id]
    }).onDelete("cascade"),
    index("btapSchedulingEventLog_eventTypeId_idx").on(table.eventTypeId),
    index("btapSchedulingEventLog_eventId_idx").on(table.eventId),
    index("btapSchedulingEventLog_seriesId_idx").on(table.seriesId),
    index("btapSchedulingEventLog_bookingId_idx").on(table.bookingId),
    index("btapSchedulingEventLog_userId_idx").on(table.userId)
  ]
)

export const btapLocationsLocation = sqliteTable(
  "btap_locations_location",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    name: text("name").notNull(),
    address: text("address").notNull(),
    directions: text("directions").notNull(),
    scheduleId: text("schedule_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("btapLocationsLocation_orgId_idx").on(table.orgId)]
)

export const btapLocationsRoom = sqliteTable(
  "btap_locations_room",
  {
    id: text("id").primaryKey(),
    locationId: text("location_id").notNull(),
    name: text("name").notNull(),
    people: integer("people").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    foreignKey({
      name: "btap_locations_room_location_id_fk",
      columns: [table.locationId],
      foreignColumns: [btapLocationsLocation.id]
    }).onDelete("cascade"),
    index("btapLocationsRoom_locationId_idx").on(table.locationId)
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

export const btapSchedulingScheduleRelations = relations(btapSchedulingSchedule, ({ many }) => ({
  btapSchedulingResources: many(btapSchedulingResource),
  btapSchedulingEventTypes: many(btapSchedulingEventType),
  btapSchedulingEventTypeHosts: many(btapSchedulingEventTypeHost)
}))

export const btapSchedulingResourceRelations = relations(btapSchedulingResource, ({ one, many }) => ({
  btapSchedulingSchedule: one(btapSchedulingSchedule, {
    fields: [btapSchedulingResource.scheduleId],
    references: [btapSchedulingSchedule.id]
  }),
  btapSchedulingEventTypeResources: many(btapSchedulingEventTypeResource),
  btapSchedulingEventSeriesResources: many(btapSchedulingEventSeriesResource),
  btapSchedulingEventResources: many(btapSchedulingEventResource)
}))

export const btapSchedulingEventTypeRelations = relations(btapSchedulingEventType, ({ one, many }) => ({
  btapSchedulingSchedule: one(btapSchedulingSchedule, {
    fields: [btapSchedulingEventType.scheduleId],
    references: [btapSchedulingSchedule.id]
  }),
  btapSchedulingEventTypeHosts: many(btapSchedulingEventTypeHost),
  btapSchedulingEventTypeResources: many(btapSchedulingEventTypeResource),
  btapSchedulingEventSeriess: many(btapSchedulingEventSeries),
  btapSchedulingEvents: many(btapSchedulingEvent),
  btapSchedulingEventLogs: many(btapSchedulingEventLog)
}))

export const btapSchedulingEventTypeHostRelations = relations(btapSchedulingEventTypeHost, ({ one }) => ({
  btapSchedulingEventType: one(btapSchedulingEventType, {
    fields: [btapSchedulingEventTypeHost.eventTypeId],
    references: [btapSchedulingEventType.id]
  }),
  btapSchedulingSchedule: one(btapSchedulingSchedule, {
    fields: [btapSchedulingEventTypeHost.scheduleId],
    references: [btapSchedulingSchedule.id]
  })
}))

export const btapSchedulingEventTypeResourceRelations = relations(btapSchedulingEventTypeResource, ({ one }) => ({
  btapSchedulingEventType: one(btapSchedulingEventType, {
    fields: [btapSchedulingEventTypeResource.eventTypeId],
    references: [btapSchedulingEventType.id]
  }),
  btapSchedulingResource: one(btapSchedulingResource, {
    fields: [btapSchedulingEventTypeResource.resourceId],
    references: [btapSchedulingResource.id]
  })
}))

export const btapSchedulingEventSeriesRelations = relations(btapSchedulingEventSeries, ({ one, many }) => ({
  btapSchedulingEventType: one(btapSchedulingEventType, {
    fields: [btapSchedulingEventSeries.eventTypeId],
    references: [btapSchedulingEventType.id]
  }),
  btapSchedulingEventSeriesHosts: many(btapSchedulingEventSeriesHost),
  btapSchedulingEventSeriesResources: many(btapSchedulingEventSeriesResource),
  btapSchedulingEvents: many(btapSchedulingEvent),
  btapSchedulingBookings: many(btapSchedulingBooking),
  btapSchedulingEventLogs: many(btapSchedulingEventLog)
}))

export const btapSchedulingEventSeriesHostRelations = relations(btapSchedulingEventSeriesHost, ({ one }) => ({
  btapSchedulingEventSeries: one(btapSchedulingEventSeries, {
    fields: [btapSchedulingEventSeriesHost.seriesId],
    references: [btapSchedulingEventSeries.id]
  })
}))

export const btapSchedulingEventSeriesResourceRelations = relations(btapSchedulingEventSeriesResource, ({ one }) => ({
  btapSchedulingEventSeries: one(btapSchedulingEventSeries, {
    fields: [btapSchedulingEventSeriesResource.seriesId],
    references: [btapSchedulingEventSeries.id]
  }),
  btapSchedulingResource: one(btapSchedulingResource, {
    fields: [btapSchedulingEventSeriesResource.resourceId],
    references: [btapSchedulingResource.id]
  })
}))

export const btapSchedulingEventRelations = relations(btapSchedulingEvent, ({ one, many }) => ({
  btapSchedulingEventType: one(btapSchedulingEventType, {
    fields: [btapSchedulingEvent.eventTypeId],
    references: [btapSchedulingEventType.id]
  }),
  btapSchedulingEventSeries: one(btapSchedulingEventSeries, {
    fields: [btapSchedulingEvent.seriesId],
    references: [btapSchedulingEventSeries.id]
  }),
  btapSchedulingEventResources: many(btapSchedulingEventResource),
  btapSchedulingEventAttendees: many(btapSchedulingEventAttendee),
  btapSchedulingEventLogs: many(btapSchedulingEventLog)
}))

export const btapSchedulingEventResourceRelations = relations(btapSchedulingEventResource, ({ one }) => ({
  btapSchedulingEvent: one(btapSchedulingEvent, {
    fields: [btapSchedulingEventResource.eventId],
    references: [btapSchedulingEvent.id]
  }),
  btapSchedulingResource: one(btapSchedulingResource, {
    fields: [btapSchedulingEventResource.resourceId],
    references: [btapSchedulingResource.id]
  })
}))

export const btapSchedulingBookingRelations = relations(btapSchedulingBooking, ({ one, many }) => ({
  btapSchedulingEventSeries: one(btapSchedulingEventSeries, {
    fields: [btapSchedulingBooking.seriesId],
    references: [btapSchedulingEventSeries.id]
  }),
  btapSchedulingEventAttendees: many(btapSchedulingEventAttendee),
  btapSchedulingEventLogs: many(btapSchedulingEventLog)
}))

export const btapSchedulingEventAttendeeRelations = relations(btapSchedulingEventAttendee, ({ one }) => ({
  btapSchedulingEvent: one(btapSchedulingEvent, {
    fields: [btapSchedulingEventAttendee.eventId],
    references: [btapSchedulingEvent.id]
  }),
  btapSchedulingBooking: one(btapSchedulingBooking, {
    fields: [btapSchedulingEventAttendee.bookingId],
    references: [btapSchedulingBooking.id]
  })
}))

export const btapSchedulingEventLogRelations = relations(btapSchedulingEventLog, ({ one }) => ({
  btapSchedulingEventType: one(btapSchedulingEventType, {
    fields: [btapSchedulingEventLog.eventTypeId],
    references: [btapSchedulingEventType.id]
  }),
  btapSchedulingEvent: one(btapSchedulingEvent, {
    fields: [btapSchedulingEventLog.eventId],
    references: [btapSchedulingEvent.id]
  }),
  btapSchedulingEventSeries: one(btapSchedulingEventSeries, {
    fields: [btapSchedulingEventLog.seriesId],
    references: [btapSchedulingEventSeries.id]
  }),
  btapSchedulingBooking: one(btapSchedulingBooking, {
    fields: [btapSchedulingEventLog.bookingId],
    references: [btapSchedulingBooking.id]
  })
}))

export const btapLocationsLocationRelations = relations(btapLocationsLocation, ({ many }) => ({
  btapLocationsRooms: many(btapLocationsRoom)
}))

export const btapLocationsRoomRelations = relations(btapLocationsRoom, ({ one }) => ({
  btapLocationsLocation: one(btapLocationsLocation, {
    fields: [btapLocationsRoom.locationId],
    references: [btapLocationsLocation.id]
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
