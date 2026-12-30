import type { FeatureSchema } from "better-apps"
import type {
  Answer,
  AvailabilityMethod,
  BookingStatus,
  DateOverride,
  EndingRule,
  EventStatus,
  SharedSettings,
  Waitlist,
  WeeklyHours
} from "./records.js"

export const scheduleModel = "scheduling.schedule"
export const eventTypeModel = "scheduling.eventType"
export const eventTypeHostModel = "scheduling.eventTypeHost"
export const seriesModel = "scheduling.eventSeries"
export const seriesHostModel = "scheduling.eventSeriesHost"
export const eventModel = "scheduling.event"
export const resourceModel = "scheduling.resource"
export const eventTypeResourceModel = "scheduling.eventTypeResource"
export const seriesResourceModel = "scheduling.eventSeriesResource"
export const eventResourceModel = "scheduling.eventResource"
export const bookingModel = "scheduling.booking"
export const attendeeModel = "scheduling.eventAttendee"
export const logModel = "scheduling.eventLog"

const text = { type: "string", required: true } as const
const optionalText = { type: "string", required: false } as const
const date = { type: "date", required: true } as const
const optionalDate = { type: "date", required: false } as const
const flag = { type: "boolean", required: true } as const
const optionalFlag = { type: "boolean", required: false } as const
const json = { type: "json", required: true } as const
const optionalJson = { type: "json", required: false } as const
const number = { type: "number", required: true } as const
const optionalNumber = { type: "number", required: false } as const

export const schedulingSchema = {
  schedule: {
    fields: {
      /** Whose hours they are. Empty for a location's. */
      userId: optionalText,
      /**
       * Where a location is, `""` without an organization. Empty for a person, who has the same hours in all of theirs.
       */
      orgId: optionalText,
      name: text,
      timeZone: text,
      hours: json,
      overrides: json,
      maxPerDay: optionalNumber,
      /** Their user id on their default schedule. Unique, so they have one at most. */
      defaultKey: { ...optionalText, unique: true },
      createdAt: date
    },
    indexes: [{ fields: ["userId"] }, { fields: ["orgId"] }]
  },
  /** Something that only one event can use at a time. What it is, only the app knows. */
  resource: {
    fields: {
      /** `""` without an organization, so an index finds those too. */
      orgId: text,
      /** When it's open. Empty when that's always. */
      scheduleId: {
        ...optionalText,
        references: { model: "schedule", field: "id", onDelete: "restrict" },
        index: true
      },
      /** The number of the last change that gave it to an event or a series, or that moved an event that has it. */
      lastNumber: number
    },
    indexes: [{ fields: ["orgId"] }]
  },
  eventType: {
    fields: {
      /** `""` without an organization, so an index finds those too. */
      orgId: text,
      title: text,
      /** The hours of the location it's at. They can't be deleted while it is. */
      scheduleId: {
        ...optionalText,
        references: { model: "schedule", field: "id", onDelete: "restrict" },
        index: true
      },
      settings: json,
      metadata: optionalJson,
      createdBy: optionalText,
      archivedAt: optionalDate,
      /** The number of its last change, which the next one follows. */
      lastNumber: number,
      createdAt: date,
      updatedAt: date
    },
    indexes: [{ fields: ["orgId", "createdAt"] }]
  },
  eventTypeHost: {
    fields: {
      eventTypeId: { ...text, references: { model: "eventType", field: "id", onDelete: "cascade" } },
      userId: text,
      /** Empty for their default schedule. */
      scheduleId: {
        ...optionalText,
        references: { model: "schedule", field: "id", onDelete: "set null" },
        index: true
      },
      /** Whether they attend every time, and not in turns. */
      isFixed: flag,
      /** One host from each group attends. */
      group: optionalText,
      /** When they got the newest event of this type that they still have. */
      lastTurnAt: optionalDate,
      createdAt: date
    },
    indexes: [{ fields: ["eventTypeId", "userId"], unique: true }, { fields: ["userId"] }]
  },
  /** What each event that's booked from an event type uses. */
  eventTypeResource: {
    fields: {
      eventTypeId: { ...text, references: { model: "eventType", field: "id", onDelete: "cascade" } },
      resourceId: { ...text, references: { model: "resource", field: "id", onDelete: "restrict" } }
    },
    indexes: [{ fields: ["eventTypeId", "resourceId"], unique: true }, { fields: ["resourceId"] }]
  },
  eventSeries: {
    fields: {
      orgId: text,
      /** The event type of appointments that repeat. Empty for what a host made. */
      eventTypeId: {
        ...optionalText,
        references: { model: "eventType", field: "id", onDelete: "set null" },
        index: true
      },
      status: text,
      title: text,
      description: optionalText,
      /** The local time of the rule's first date, such as `2027-01-12T18:00`. */
      startTime: text,
      timeZone: text,
      /** The `RRULE` that says which days. */
      recurrence: text,
      /** The days it leaves out, in its own time zone. Empty when there are none. */
      excludedDates: { type: "string[]", required: false },
      /** The rule's last day that's on the calendar. The next dates are the ones after it. */
      plannedUntil: text,
      /** Whether people sign up for all of it, and not for a date. */
      bookedAsWhole: flag,
      settings: json,
      metadata: optionalJson,
      createdBy: optionalText,
      /** The start of its first and last date that's on, wherever a host moved them. */
      firstStartTime: date,
      lastStartTime: date,
      nextDueAt: optionalDate,
      lastNumber: number,
      createdAt: date,
      updatedAt: date
    },
    indexes: [{ fields: ["orgId", "lastStartTime"] }]
  },
  /** Who hosts the dates that are added to a series. */
  eventSeriesHost: {
    fields: {
      seriesId: { ...text, references: { model: "eventSeries", field: "id", onDelete: "cascade" } },
      userId: text,
      createdAt: date
    },
    indexes: [{ fields: ["seriesId", "userId"], unique: true }, { fields: ["userId"] }]
  },
  /** What the dates that are added to a series use. */
  eventSeriesResource: {
    fields: {
      seriesId: { ...text, references: { model: "eventSeries", field: "id", onDelete: "cascade" } },
      resourceId: { ...text, references: { model: "resource", field: "id", onDelete: "cascade" } }
    },
    indexes: [{ fields: ["seriesId", "resourceId"], unique: true }, { fields: ["resourceId"] }]
  },
  event: {
    fields: {
      orgId: text,
      /** Empty for an event that a host made. */
      eventTypeId: { ...optionalText, references: { model: "eventType", field: "id", onDelete: "set null" } },
      seriesId: { ...optionalText, references: { model: "eventSeries", field: "id", onDelete: "set null" } },
      /** Which date of its series it is. Unique, so two changes can't add the same one. */
      position: optionalNumber,
      /** The start that the rule of its series gave it. */
      originalStartTime: optionalDate,
      status: text,
      title: text,
      description: optionalText,
      startTime: date,
      endTime: date,
      /** The one it was set in. */
      timeZone: text,
      /** Its own copy, so a change to its event type never reaches it. */
      settings: json,
      metadata: optionalJson,
      /** The host or manager who made it. Empty when a booking did, or the app's own server. */
      createdBy: optionalText,
      reason: optionalText,
      /** `attendee`, `user`, `app`, or the rule that ended it. */
      endedBy: optionalText,
      endedById: optionalText,
      /** What a host changed on this event alone. */
      changedAlone: { type: "string[]", required: true },
      /** When its timer runs. */
      nextDueAt: optionalDate,
      /** The number of its last entry in the log. */
      lastNumber: number,
      createdAt: date,
      updatedAt: date
    },
    indexes: [
      { fields: ["orgId", "startTime"] },
      { fields: ["eventTypeId", "startTime"] },
      { fields: ["seriesId", "startTime"] },
      { fields: ["seriesId", "position"], unique: true }
    ]
  },
  /** What an event uses. Only these say that a resource is taken, from the event's start to its end. */
  eventResource: {
    fields: {
      eventId: { ...text, references: { model: "event", field: "id", onDelete: "cascade" } },
      resourceId: { ...text, references: { model: "resource", field: "id", onDelete: "cascade" } }
    },
    indexes: [{ fields: ["eventId", "resourceId"], unique: true }, { fields: ["resourceId"] }]
  },
  booking: {
    fields: {
      /** Opens it without an account. */
      key: { ...text, unique: true },
      /** Sent twice with this, it's booked once. */
      idempotencyKey: { ...optionalText, unique: true },
      userId: optionalText,
      name: optionalText,
      email: optionalText,
      timeZone: optionalText,
      /** Whether a host asked them to come, and they didn't book it themselves. */
      isInvited: flag,
      additionalFields: optionalJson,
      /**
       * The series it's for, when that's booked as a whole. Empty when it's for dates, which have all of this
       * themselves.
       */
      seriesId: { ...optionalText, references: { model: "eventSeries", field: "id", onDelete: "cascade" } },
      /** What they have in the series, such as `confirmed`. Their row on each date that's left says the same. */
      status: optionalText,
      /** Their number on the waitlist of the series. It stays when they get a place, which then came from there. */
      waitNumber: optionalNumber,
      requestId: optionalText,
      answerBy: optionalDate,
      reason: optionalText,
      endedBy: optionalText,
      endedById: optionalText,
      /** Taken by what's about several of its dates at once, such as a request. */
      lastNumber: number,
      createdAt: date,
      updatedAt: date
    },
    indexes: [
      { fields: ["userId"] },
      { fields: ["email"] },
      { fields: ["seriesId", "status", "waitNumber", "answerBy"] }
    ]
  },
  eventAttendee: {
    fields: {
      /** Empty on a row that only keeps one of someone's numbers. */
      eventId: { ...optionalText, references: { model: "event", field: "id", onDelete: "cascade" } },
      /** Empty for a host. */
      bookingId: { ...optionalText, references: { model: "booking", field: "id", onDelete: "cascade" } },
      // The event's own, since an index can't cover two tables.
      orgId: text,
      startTime: date,
      eventTypeId: optionalText,
      role: text,
      status: text,
      /** Their number on the waitlist of this date. It stays when they get a place, which then came from there. */
      waitNumber: optionalNumber,
      userId: optionalText,
      /** The address of someone without an account. */
      email: optionalText,
      answer: optionalText,
      comment: optionalText,
      proposedStartTime: optionalDate,
      proposedEndTime: optionalDate,
      answeredAt: optionalDate,
      /** The last request it was part of. An answer names it, so nobody says yes to a time they haven't seen. */
      requestId: optionalText,
      /**
       * When a request or an offered place ends by itself. The hosts of a request have it too, since that's how long it
       * holds their time.
       */
      answerBy: optionalDate,
      reason: optionalText,
      endedBy: optionalText,
      endedById: optionalText,
      /** Whether they came. Empty until a host says. */
      attended: optionalFlag,
      busyFrom: optionalDate,
      busyTo: optionalDate,
      /**
       * What a change that sets when they're busy takes. Nobody has one twice, so two changes can't take the same time.
       */
      busyNumber: optionalNumber,
      createdAt: date,
      updatedAt: date
    },
    indexes: [
      // The last two are for counting who's in and who waits without reading any rows.
      { fields: ["eventId", "role", "status", "waitNumber", "answerBy"] },
      { fields: ["userId", "startTime"] },
      { fields: ["email", "startTime"] },
      // The booking is for finding the bookings of an organization at some time without reading any rows.
      { fields: ["orgId", "startTime", "bookingId"] },
      { fields: ["orgId", "status", "startTime"] },
      { fields: ["bookingId", "startTime"] },
      { fields: ["eventTypeId", "startTime"] },
      { fields: ["eventTypeId", "userId", "createdAt"] },
      { fields: ["userId", "busyNumber"], unique: true }
    ]
  },
  eventLog: {
    fields: {
      eventTypeId: {
        ...optionalText,
        references: { model: "eventType", field: "id", onDelete: "cascade" },
        index: true
      },
      eventId: { ...optionalText, references: { model: "event", field: "id", onDelete: "cascade" }, index: true },
      seriesId: {
        ...optionalText,
        references: { model: "eventSeries", field: "id", onDelete: "cascade" },
        index: true
      },
      bookingId: {
        ...optionalText,
        references: { model: "booking", field: "id", onDelete: "cascade" },
        index: true
      },
      /**
       * What the entry is about and its number, such as `event:{id}:3`. Unique, so two changes can't follow the same
       * one.
       */
      logKey: { ...text, unique: true },
      /** `attendee`, `user`, `app`, or the rule that did it. */
      changedBy: text,
      userId: { ...optionalText, index: true },
      type: text,
      details: optionalJson,
      createdAt: date
    }
  }
} as const satisfies FeatureSchema

/** What an event type keeps in `settings`, with dates as text. */
export type EventTypeSettings = Omit<SharedSettings, "opensAt" | "closesAt"> & {
  opensAt: string | null
  closesAt: string | null
  description: string | null
  location: string | null
  availabilityMethod: AvailabilityMethod
  durationMinutes: number
  intervalMinutes: number | null
  bufferBefore: number
  bufferAfter: number
  availableDaysInFuture: number
  maxPerDay: number | null
  hours: WeeklyHours | null
  /** The rule that someone's own appointments repeat by, without an end. */
  recurrence: string | null
  /** How many dates someone can book at once, when it repeats. */
  maxOccurrences: number
  isPaused: boolean
}

/** What an event keeps in `settings`: its event type's, without what the event says itself. */
export type EventSettings = Omit<
  EventTypeSettings,
  "description" | "availabilityMethod" | "durationMinutes" | "recurrence" | "maxOccurrences" | "isPaused"
> & {
  /** Only something that a host made has one. */
  waitlist: Waitlist | null
}

/** What a series keeps in `settings`, for the dates that are added to it. */
export type SeriesSettings = EventSettings & { durationMinutes: number }

export type ScheduleRow = {
  id: string
  userId: string | null
  orgId: string | null
  name: string
  timeZone: string
  hours: WeeklyHours
  overrides: DateOverride[]
  maxPerDay: number | null
  defaultKey: string | null
  createdAt: Date
}

export type EventTypeRow = {
  id: string
  orgId: string
  title: string
  scheduleId: string | null
  settings: EventTypeSettings
  metadata: Record<string, unknown> | null
  createdBy: string | null
  archivedAt: Date | null
  lastNumber: number
  createdAt: Date
  updatedAt: Date
}

export type EventTypeHostRow = {
  id: string
  eventTypeId: string
  userId: string
  scheduleId: string | null
  isFixed: boolean
  group: string | null
  lastTurnAt: Date | null
  createdAt: Date
}

export type ResourceRow = { id: string; orgId: string; scheduleId: string | null; lastNumber: number }

/** Who did something, as it's kept: a kind of person, the app, or a rule. */
export type ChangedBy = "attendee" | "user" | "app" | EndingRule

export type SeriesRow = {
  id: string
  orgId: string
  eventTypeId: string | null
  status: EventStatus
  title: string
  description: string | null
  startTime: string
  timeZone: string
  recurrence: string
  excludedDates: string[] | null
  plannedUntil: string
  bookedAsWhole: boolean
  settings: SeriesSettings
  metadata: Record<string, unknown> | null
  createdBy: string | null
  firstStartTime: Date
  lastStartTime: Date
  nextDueAt: Date | null
  lastNumber: number
  createdAt: Date
  updatedAt: Date
}

export type SeriesHostRow = { id: string; seriesId: string; userId: string; createdAt: Date }

export type EventRow = {
  id: string
  orgId: string
  eventTypeId: string | null
  seriesId: string | null
  position: number | null
  originalStartTime: Date | null
  status: EventStatus
  title: string
  description: string | null
  startTime: Date
  endTime: Date
  timeZone: string
  settings: EventSettings
  metadata: Record<string, unknown> | null
  createdBy: string | null
  reason: string | null
  endedBy: ChangedBy | null
  endedById: string | null
  changedAlone: string[]
  nextDueAt: Date | null
  lastNumber: number
  createdAt: Date
  updatedAt: Date
}

export type BookingRow = {
  id: string
  key: string
  idempotencyKey: string | null
  userId: string | null
  name: string | null
  email: string | null
  timeZone: string | null
  isInvited: boolean
  additionalFields: Record<string, unknown> | null
  seriesId: string | null
  status: AttendeeRow["status"] | null
  waitNumber: number | null
  requestId: string | null
  answerBy: Date | null
  reason: string | null
  endedBy: ChangedBy | null
  endedById: string | null
  lastNumber: number
  createdAt: Date
  updatedAt: Date
}

export type AttendeeRow = {
  id: string
  eventId: string | null
  bookingId: string | null
  orgId: string
  startTime: Date
  eventTypeId: string | null
  role: "host" | "attendee"
  /** A host who was taken off is `replaced`. Their row only keeps its number. */
  status: BookingStatus | "replaced"
  waitNumber: number | null
  userId: string | null
  email: string | null
  answer: Answer | null
  comment: string | null
  proposedStartTime: Date | null
  proposedEndTime: Date | null
  answeredAt: Date | null
  requestId: string | null
  answerBy: Date | null
  reason: string | null
  endedBy: ChangedBy | null
  endedById: string | null
  attended: boolean | null
  busyFrom: Date | null
  busyTo: Date | null
  busyNumber: number | null
  createdAt: Date
  updatedAt: Date
}

export type LogRow = {
  id: string
  eventTypeId: string | null
  eventId: string | null
  seriesId: string | null
  bookingId: string | null
  logKey: string
  changedBy: ChangedBy
  userId: string | null
  type: string
  details: Record<string, unknown> | null
  createdAt: Date
}
