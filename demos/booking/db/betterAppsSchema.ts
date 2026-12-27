import { relations } from "drizzle-orm"
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core"

export const schedule = sqliteTable(
  "schedule",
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
  (table) => [index("schedule_userId_idx").on(table.userId), index("schedule_orgId_idx").on(table.orgId)]
)

export const resource = sqliteTable(
  "resource",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    scheduleId: text("schedule_id").references(() => schedule.id, {
      onDelete: "restrict"
    }),
    lastNumber: integer("last_number").notNull()
  },
  (table) => [index("resource_orgId_idx").on(table.orgId), index("resource_scheduleId_idx").on(table.scheduleId)]
)

export const eventType = sqliteTable(
  "event_type",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    title: text("title").notNull(),
    scheduleId: text("schedule_id").references(() => schedule.id, {
      onDelete: "restrict"
    }),
    settings: text("settings", { mode: "json" }).notNull(),
    metadata: text("metadata", { mode: "json" }),
    createdBy: text("created_by"),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    lastNumber: integer("last_number").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    index("eventType_orgId_createdAt_idx").on(table.orgId, table.createdAt),
    index("eventType_scheduleId_idx").on(table.scheduleId)
  ]
)

export const eventTypeHost = sqliteTable(
  "event_type_host",
  {
    id: text("id").primaryKey(),
    eventTypeId: text("event_type_id")
      .notNull()
      .references(() => eventType.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    scheduleId: text("schedule_id").references(() => schedule.id, {
      onDelete: "set null"
    }),
    isFixed: integer("is_fixed", { mode: "boolean" }).notNull(),
    group: text("group"),
    lastTurnAt: integer("last_turn_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    uniqueIndex("eventTypeHost_eventTypeId_userId_uidx").on(table.eventTypeId, table.userId),
    index("eventTypeHost_userId_idx").on(table.userId),
    index("eventTypeHost_scheduleId_idx").on(table.scheduleId)
  ]
)

export const eventTypeResource = sqliteTable(
  "event_type_resource",
  {
    id: text("id").primaryKey(),
    eventTypeId: text("event_type_id")
      .notNull()
      .references(() => eventType.id, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => resource.id, { onDelete: "restrict" })
  },
  (table) => [
    uniqueIndex("eventTypeResource_eventTypeId_resourceId_uidx").on(table.eventTypeId, table.resourceId),
    index("eventTypeResource_resourceId_idx").on(table.resourceId)
  ]
)

export const eventSeries = sqliteTable(
  "event_series",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventTypeId: text("event_type_id").references(() => eventType.id, {
      onDelete: "set null"
    }),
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
    index("eventSeries_orgId_lastStartTime_idx").on(table.orgId, table.lastStartTime),
    index("eventSeries_eventTypeId_idx").on(table.eventTypeId)
  ]
)

export const eventSeriesHost = sqliteTable(
  "event_series_host",
  {
    id: text("id").primaryKey(),
    seriesId: text("series_id")
      .notNull()
      .references(() => eventSeries.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    uniqueIndex("eventSeriesHost_seriesId_userId_uidx").on(table.seriesId, table.userId),
    index("eventSeriesHost_userId_idx").on(table.userId)
  ]
)

export const eventSeriesResource = sqliteTable(
  "event_series_resource",
  {
    id: text("id").primaryKey(),
    seriesId: text("series_id")
      .notNull()
      .references(() => eventSeries.id, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => resource.id, { onDelete: "cascade" })
  },
  (table) => [
    uniqueIndex("eventSeriesResource_seriesId_resourceId_uidx").on(table.seriesId, table.resourceId),
    index("eventSeriesResource_resourceId_idx").on(table.resourceId)
  ]
)

export const scheduledEvent = sqliteTable(
  "scheduled_event",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    eventTypeId: text("event_type_id").references(() => eventType.id, {
      onDelete: "set null"
    }),
    seriesId: text("series_id").references(() => eventSeries.id, {
      onDelete: "set null"
    }),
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
    index("scheduledEvent_orgId_startTime_idx").on(table.orgId, table.startTime),
    index("scheduledEvent_eventTypeId_startTime_idx").on(table.eventTypeId, table.startTime),
    index("scheduledEvent_seriesId_startTime_idx").on(table.seriesId, table.startTime),
    uniqueIndex("scheduledEvent_seriesId_position_uidx").on(table.seriesId, table.position)
  ]
)

export const eventResource = sqliteTable(
  "event_resource",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => scheduledEvent.id, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => resource.id, { onDelete: "cascade" })
  },
  (table) => [
    uniqueIndex("eventResource_eventId_resourceId_uidx").on(table.eventId, table.resourceId),
    index("eventResource_resourceId_idx").on(table.resourceId)
  ]
)

export const booking = sqliteTable(
  "booking",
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
    seriesId: text("series_id").references(() => eventSeries.id, {
      onDelete: "cascade"
    }),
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
    index("booking_userId_idx").on(table.userId),
    index("booking_email_idx").on(table.email),
    index("booking_seriesId_status_waitNumber_answerBy_idx").on(
      table.seriesId,
      table.status,
      table.waitNumber,
      table.answerBy
    )
  ]
)

export const eventAttendee = sqliteTable(
  "event_attendee",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id").references(() => scheduledEvent.id, {
      onDelete: "cascade"
    }),
    bookingId: text("booking_id").references(() => booking.id, {
      onDelete: "cascade"
    }),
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
    index("eventAttendee_eventId_role_status_waitNumber_answerBy_idx").on(
      table.eventId,
      table.role,
      table.status,
      table.waitNumber,
      table.answerBy
    ),
    index("eventAttendee_userId_startTime_idx").on(table.userId, table.startTime),
    index("eventAttendee_email_startTime_idx").on(table.email, table.startTime),
    index("eventAttendee_orgId_startTime_bookingId_idx").on(table.orgId, table.startTime, table.bookingId),
    index("eventAttendee_orgId_status_startTime_idx").on(table.orgId, table.status, table.startTime),
    index("eventAttendee_bookingId_startTime_idx").on(table.bookingId, table.startTime),
    index("eventAttendee_eventTypeId_startTime_idx").on(table.eventTypeId, table.startTime),
    index("eventAttendee_eventTypeId_userId_createdAt_idx").on(table.eventTypeId, table.userId, table.createdAt),
    uniqueIndex("eventAttendee_userId_busyNumber_uidx").on(table.userId, table.busyNumber)
  ]
)

export const eventLog = sqliteTable(
  "event_log",
  {
    id: text("id").primaryKey(),
    eventTypeId: text("event_type_id").references(() => eventType.id, {
      onDelete: "cascade"
    }),
    eventId: text("event_id").references(() => scheduledEvent.id, {
      onDelete: "cascade"
    }),
    seriesId: text("series_id").references(() => eventSeries.id, {
      onDelete: "cascade"
    }),
    bookingId: text("booking_id").references(() => booking.id, {
      onDelete: "cascade"
    }),
    logKey: text("log_key").notNull().unique(),
    changedBy: text("changed_by").notNull(),
    userId: text("user_id"),
    type: text("type").notNull(),
    details: text("details", { mode: "json" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [
    index("eventLog_eventTypeId_idx").on(table.eventTypeId),
    index("eventLog_eventId_idx").on(table.eventId),
    index("eventLog_seriesId_idx").on(table.seriesId),
    index("eventLog_bookingId_idx").on(table.bookingId),
    index("eventLog_userId_idx").on(table.userId)
  ]
)

export const location = sqliteTable(
  "location",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    name: text("name").notNull(),
    address: text("address").notNull(),
    directions: text("directions").notNull(),
    scheduleId: text("schedule_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("location_orgId_idx").on(table.orgId)]
)

export const room = sqliteTable(
  "room",
  {
    id: text("id").primaryKey(),
    locationId: text("location_id")
      .notNull()
      .references(() => location.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    people: integer("people").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
  },
  (table) => [index("room_locationId_idx").on(table.locationId)]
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

export const scheduleRelations = relations(schedule, ({ many }) => ({
  resources: many(resource),
  eventTypes: many(eventType),
  eventTypeHosts: many(eventTypeHost)
}))

export const resourceRelations = relations(resource, ({ one, many }) => ({
  schedule: one(schedule, {
    fields: [resource.scheduleId],
    references: [schedule.id]
  }),
  eventTypeResources: many(eventTypeResource),
  eventSeriesResources: many(eventSeriesResource),
  eventResources: many(eventResource)
}))

export const eventTypeRelations = relations(eventType, ({ one, many }) => ({
  schedule: one(schedule, {
    fields: [eventType.scheduleId],
    references: [schedule.id]
  }),
  eventTypeHosts: many(eventTypeHost),
  eventTypeResources: many(eventTypeResource),
  eventSeriess: many(eventSeries),
  scheduledEvents: many(scheduledEvent),
  eventLogs: many(eventLog)
}))

export const eventTypeHostRelations = relations(eventTypeHost, ({ one }) => ({
  eventType: one(eventType, {
    fields: [eventTypeHost.eventTypeId],
    references: [eventType.id]
  }),
  schedule: one(schedule, {
    fields: [eventTypeHost.scheduleId],
    references: [schedule.id]
  })
}))

export const eventTypeResourceRelations = relations(eventTypeResource, ({ one }) => ({
  eventType: one(eventType, {
    fields: [eventTypeResource.eventTypeId],
    references: [eventType.id]
  }),
  resource: one(resource, {
    fields: [eventTypeResource.resourceId],
    references: [resource.id]
  })
}))

export const eventSeriesRelations = relations(eventSeries, ({ one, many }) => ({
  eventType: one(eventType, {
    fields: [eventSeries.eventTypeId],
    references: [eventType.id]
  }),
  eventSeriesHosts: many(eventSeriesHost),
  eventSeriesResources: many(eventSeriesResource),
  scheduledEvents: many(scheduledEvent),
  bookings: many(booking),
  eventLogs: many(eventLog)
}))

export const eventSeriesHostRelations = relations(eventSeriesHost, ({ one }) => ({
  eventSeries: one(eventSeries, {
    fields: [eventSeriesHost.seriesId],
    references: [eventSeries.id]
  })
}))

export const eventSeriesResourceRelations = relations(eventSeriesResource, ({ one }) => ({
  eventSeries: one(eventSeries, {
    fields: [eventSeriesResource.seriesId],
    references: [eventSeries.id]
  }),
  resource: one(resource, {
    fields: [eventSeriesResource.resourceId],
    references: [resource.id]
  })
}))

export const scheduledEventRelations = relations(scheduledEvent, ({ one, many }) => ({
  eventType: one(eventType, {
    fields: [scheduledEvent.eventTypeId],
    references: [eventType.id]
  }),
  eventSeries: one(eventSeries, {
    fields: [scheduledEvent.seriesId],
    references: [eventSeries.id]
  }),
  eventResources: many(eventResource),
  eventAttendees: many(eventAttendee),
  eventLogs: many(eventLog)
}))

export const eventResourceRelations = relations(eventResource, ({ one }) => ({
  scheduledEvent: one(scheduledEvent, {
    fields: [eventResource.eventId],
    references: [scheduledEvent.id]
  }),
  resource: one(resource, {
    fields: [eventResource.resourceId],
    references: [resource.id]
  })
}))

export const bookingRelations = relations(booking, ({ one, many }) => ({
  eventSeries: one(eventSeries, {
    fields: [booking.seriesId],
    references: [eventSeries.id]
  }),
  eventAttendees: many(eventAttendee),
  eventLogs: many(eventLog)
}))

export const eventAttendeeRelations = relations(eventAttendee, ({ one }) => ({
  scheduledEvent: one(scheduledEvent, {
    fields: [eventAttendee.eventId],
    references: [scheduledEvent.id]
  }),
  booking: one(booking, {
    fields: [eventAttendee.bookingId],
    references: [booking.id]
  })
}))

export const eventLogRelations = relations(eventLog, ({ one }) => ({
  eventType: one(eventType, {
    fields: [eventLog.eventTypeId],
    references: [eventType.id]
  }),
  scheduledEvent: one(scheduledEvent, {
    fields: [eventLog.eventId],
    references: [scheduledEvent.id]
  }),
  eventSeries: one(eventSeries, {
    fields: [eventLog.seriesId],
    references: [eventSeries.id]
  }),
  booking: one(booking, {
    fields: [eventLog.bookingId],
    references: [booking.id]
  })
}))

export const locationRelations = relations(location, ({ many }) => ({
  rooms: many(room)
}))

export const roomRelations = relations(room, ({ one }) => ({
  location: one(location, {
    fields: [room.locationId],
    references: [location.id]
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

export const attachmentFileRelations = relations(attachmentFile, ({ many }) => ({
  attachments: many(attachment)
}))

export const attachmentRelations = relations(attachment, ({ one }) => ({
  attachmentFile: one(attachmentFile, {
    fields: [attachment.fileId],
    references: [attachmentFile.id]
  })
}))
