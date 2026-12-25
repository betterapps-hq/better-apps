import { z } from "zod"
import { largestPage, longestBreak, longestEvent, type SchedulingLimits } from "./limits.js"
import { addDays, datesBetween, isDate, isInCalendar, isTimeZone, minutesOf } from "./localTime.js"
import type { Reminder } from "./records.js"

// An id is whatever the app's identity provider or scheduling itself made.
const id = z.string().min(1).max(255)
const title = z.string().trim().min(1).max(200)
const description = z.string().max(10_000)
const location = z.string().max(2000)
const personName = z.string().trim().min(1).max(200)
const email = z.string().trim().max(320).toLowerCase().pipe(z.email())
const timeZone = z.string().max(100).refine(isTimeZone, "Use a time zone such as Europe/London.")
/** A moment: a `Date`, or ISO text with its offset. Not coerced, or a number would pass for one. */
const moment = z.union(
  [z.date(), z.iso.datetime({ offset: true }).transform((text) => new Date(text))],
  "Use a date, or ISO text such as 2027-01-05T09:00:00Z."
)
/** A moment that something can be at. */
const eventTime = moment.refine(isInCalendar, "Use a date between the years 1000 and 9000.")
const localMoment = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:00(\.0+)?)?$/, "Use a moment, or a local time such as 2027-01-12T18:00.")
const minutes = (most: number, least = 0) => z.int().min(least).max(most)
/** Five years, the furthest ahead anything here counts. */
const furthest = 5 * 366 * 24 * 60
const oneOrMore = <Item extends z.ZodType<string>>(item: Item) =>
  z.union([item.transform((value) => [value]), z.array(item).max(100)])
const scalar = z.union([z.string().max(1000), z.number(), z.boolean()])
/** A filter on an app's own data. An `undefined` in one is an error, so a value that's missing never finds everything. */
export const dataFilter = z.record(
  z.string().min(1).max(200),
  z.union([scalar.transform((value) => [value]), z.array(scalar).max(100)])
)

const booking = { bookingId: id, key: z.string().max(200).optional() }
const page = {
  cursor: z.string().max(500).optional(),
  limit: z.int().min(1).max(largestPage).optional()
}

/** The checks for what the calls take. */
export function createInputs(limits: SchedulingLimits) {
  // Nothing typed is the same as nothing sent.
  const note = z
    .string()
    .trim()
    .max(limits.commentLength)
    .transform((text) => text || undefined)
  const range = z.tuple([z.string(), z.string()])
  const ranges = z
    .array(range)
    .max(limits.rangesPerDay, `A day can have up to ${limits.rangesPerDay} ranges of hours.`)
    .transform((list) => [...list].sort(([a], [b]) => a.localeCompare(b, "en")))
    .refine((list) => list.every(([from, to]) => minutesOf(from) !== null && minutesOf(to) !== null), {
      message: "Write hours as 09:00, up to 24:00.",
      abort: true
    })
    .refine((list) => list.every(([from, to]) => from < to), "Each range has to end after it starts.")
    .refine((list) => list.every(([from], index) => index === 0 || from >= list[index - 1]![1]), {
      message: "The ranges of a day can't overlap."
    })
  const hours = z.strictObject({
    MO: ranges.optional(),
    TU: ranges.optional(),
    WE: ranges.optional(),
    TH: ranges.optional(),
    FR: ranges.optional(),
    SA: ranges.optional(),
    SU: ranges.optional()
  })
  const date = z.string().refine(isDate, "Use a date such as 2027-12-25.")
  const override = z.union([
    z.strictObject({ date, hours: ranges, note: note.nullish() }),
    z
      .strictObject({ from: date, to: date, hours: ranges, note: note.nullish() })
      .refine(({ from, to }) => from <= to, "`to` can't be before `from`.")
      .refine(({ from, to }) => to <= addDays(from, 366), "One override can cover a year at most.")
  ])
  const overrides = z
    .array(override)
    .max(limits.overridesPerSchedule, `A schedule can have up to ${limits.overridesPerSchedule} date overrides.`)
    .refine((list) => {
      const dates = list
        .filter((entry) => entry.hours.length > 0)
        .flatMap((entry) => ("date" in entry ? [entry.date] : datesBetween(entry.from, entry.to)))
      return new Set(dates).size === dates.length
    }, "Two overrides can't have hours for the same day.")
  const schedule = {
    name: title,
    timeZone,
    hours,
    isDefault: z.boolean(),
    overrides: overrides.optional(),
    maxPerDay: z.int().min(1).max(1000).nullish()
  }
  const reminder = z.union([
    z.strictObject({ minutesBeforeEvent: minutes(furthest), recipient: z.enum(["hosts", "attendees"]) }),
    z.strictObject({ minutesAfterEvent: minutes(furthest), recipient: z.enum(["hosts", "attendees"]) })
  ])
  /** The settings that an event keeps, and its hosts can still change. */
  const eventSettings = {
    location: location.nullish(),
    requiresConfirmation: z.boolean().optional(),
    confirmWithin: minutes(furthest, 1).nullish(),
    minimumRescheduleNotice: minutes(furthest).optional(),
    minimumCancellationNotice: minutes(furthest).optional(),
    disableRescheduling: z.boolean().optional(),
    disableCancelling: z.boolean().optional(),
    reminders: z
      .array(reminder)
      .max(limits.remindersPerEvent, `An event can have up to ${limits.remindersPerEvent} reminders.`)
      .transform((list): Reminder[] => list)
      .optional(),
    hideHostEmail: z.boolean().optional()
  }
  /** The settings of an event type that an app can have a default for. */
  const eventTypeDefaults = {
    ...eventSettings,
    availabilityMethod: z.enum(["collective", "maxAvailability", "maxFairness"]).optional(),
    durationMinutes: minutes(longestEvent, 1).optional(),
    intervalMinutes: minutes(longestEvent, 1).nullish(),
    bufferBefore: minutes(longestBreak).optional(),
    bufferAfter: minutes(longestBreak).optional(),
    minimumBookingNotice: minutes(furthest).optional(),
    availableDaysInFuture: z.int().min(1).max(1830).optional(),
    maxPerDay: z.int().min(1).max(1000).nullish(),
    hours: hours.nullish(),
    isPublic: z.boolean().optional()
  }
  const isOnce = (hosts: readonly { userId: string }[]) =>
    new Set(hosts.map(({ userId }) => userId)).size === hosts.length
  const eventType = {
    ...eventTypeDefaults,
    title,
    description: description.nullish(),
    hosts: z
      .array(
        z.strictObject({
          userId: id,
          scheduleId: id.nullish(),
          isFixed: z.boolean().optional(),
          group: z.string().trim().min(1).max(100).nullish()
        })
      )
      .min(1, "Name at least one host.")
      .max(limits.hostsPerEventType, `An event type can have up to ${limits.hostsPerEventType} hosts.`)
      .refine(isOnce, "Name each host once.")
      .optional(),
    opensAt: moment.nullish(),
    closesAt: moment.nullish(),
    isPaused: z.boolean().optional(),
    data: z.unknown().optional()
  }
  const reason = note.optional()
  const allowConflicts = z.boolean().optional()
  const list = {
    ...page,
    from: moment.optional(),
    to: moment.optional(),
    search: z.string().trim().max(200).optional(),
    data: dataFilter.optional(),
    hostId: oneOrMore(id).optional(),
    eventTypeId: oneOrMore(id).optional(),
    mine: z.boolean().optional(),
    updatedAfter: moment.optional(),
    orgId: id.optional(),
    sort: z.literal("startTime").optional(),
    direction: z.enum(["asc", "desc"]).optional()
  }

  return {
    eventTypeDefaults: z.strictObject(eventTypeDefaults),
    listSchedules: z.strictObject({ userId: id.optional() }).default({}),
    schedule: z.strictObject({ scheduleId: id }),
    createSchedule: z.strictObject({ ...schedule, userId: id.optional() }),
    updateSchedule: z.strictObject({ ...z.object(schedule).partial().shape, scheduleId: id }),
    listEventTypes: z.strictObject({ ...page, isArchived: z.boolean().optional(), orgId: id.optional() }).default({}),
    eventType: z.strictObject({ eventTypeId: id }),
    createEventType: z.strictObject({ ...eventType, orgId: id.nullish() }),
    updateEventType: z.strictObject({
      ...z.object(eventType).partial().shape,
      eventTypeId: id,
      isArchived: z.boolean().optional()
    }),
    getAvailability: z
      .strictObject({
        eventTypeId: z.union([id, z.array(id).min(1)]).optional(),
        userIds: z
          .array(id)
          .min(1)
          .max(limits.peoplePerSearch, `One call can ask about up to ${limits.peoplePerSearch} people.`)
          .optional(),
        durationMinutes: minutes(longestEvent, 1).optional(),
        from: eventTime,
        to: eventTime,
        hostId: id.optional(),
        bookingId: id.optional(),
        eventId: id.optional(),
        key: booking.key
      })
      .refine(({ eventTypeId, userIds }) => (eventTypeId === undefined) !== (userIds === undefined), {
        message: "Ask about either an `eventTypeId` or some `userIds`.",
        path: ["eventTypeId"]
      })
      .refine(({ eventTypeId, durationMinutes }) => eventTypeId === undefined || durationMinutes === undefined, {
        message: "An event type has its own length.",
        path: ["durationMinutes"]
      })
      .refine(
        ({ userIds, hostId, bookingId, eventId, key }) =>
          userIds === undefined || [hostId, bookingId, eventId, key].every((value) => value === undefined),
        { message: "Someone's own time isn't about a host or a booking.", path: ["userIds"] }
      )
      .refine(({ eventTypeId }) => !Array.isArray(eventTypeId) || eventTypeId.length <= limits.eventTypesPerSearch, {
        message: `One call can ask about up to ${limits.eventTypesPerSearch} event types.`,
        path: ["eventTypeId"]
      })
      .refine(({ from, to }) => from < to, { message: "`to` has to be after `from`.", path: ["to"] })
      .refine(({ from, to }) => to.getTime() - from.getTime() <= (limits.daysPerSearch + 1) * 86_400_000, {
        message: `One call can ask about up to ${limits.daysPerSearch} days.`,
        path: ["to"]
      }),
    book: z.strictObject({
      eventTypeId: id,
      startTime: eventTime,
      hostId: id.optional(),
      name: personName.optional(),
      email: email.optional(),
      timeZone: timeZone.optional(),
      person: z
        .union([z.strictObject({ userId: id }), z.strictObject({ name: personName, email: email.optional() })])
        .optional(),
      additionalFields: z.unknown().optional(),
      allowConflicts,
      idempotencyKey: z.string().min(16, "Use a random key, such as a UUID.").max(200).optional()
    }),
    getBooking: z.strictObject(booking),
    updateBooking: z.strictObject({
      ...booking,
      name: personName.optional(),
      email: email.optional(),
      timeZone: timeZone.optional(),
      additionalFields: z.unknown().optional()
    }),
    rescheduleBooking: z.strictObject({ ...booking, eventId: id, startTime: eventTime, reason, allowConflicts }),
    requestReschedule: z.strictObject({
      bookingId: id,
      eventId: id,
      answer: z.enum(["yes", "no", "maybe"]),
      comment: note.optional(),
      proposedTime: z.strictObject({ startTime: eventTime, endTime: eventTime.optional() }).optional()
    }),
    cancelBooking: z.strictObject({ ...booking, reason }),
    cancelBookingEvent: z.strictObject({ ...booking, eventId: id, reason }),
    answerBookingEvent: z.strictObject({
      ...booking,
      eventId: id,
      answer: z.literal("yes", "Someone who booked cancels or moves their booking instead."),
      comment: note.optional(),
      timeZone: timeZone.optional()
    }),
    answerRequest: z
      .strictObject({ bookingId: id, requestId: id, status: z.enum(["confirmed", "declined"]), reason })
      .refine(({ status, reason: typed }) => status === "declined" || typed === undefined, {
        message: "A `reason` is for declining.",
        path: ["reason"]
      }),
    getBookingKeys: z.strictObject({
      bookingIds: z.array(id).max(limits.peoplePerCall, `One call can ask for up to ${limits.peoplePerCall} keys.`)
    }),
    getEvent: z.strictObject({ eventId: id }),
    updateEvent: z.strictObject({
      ...eventSettings,
      eventId: id,
      status: z.literal("scheduled", "To cancel an event, use cancelEvent.").optional(),
      hosts: z
        .array(z.strictObject({ userId: id }))
        .min(1, "An event needs a host.")
        .max(limits.hostsPerEvent, `Up to ${limits.hostsPerEvent} hosts can attend one event.`)
        .refine(isOnce, "Name each host once.")
        .optional(),
      startTime: z.union([eventTime, localMoment]).optional(),
      durationMinutes: minutes(longestEvent, 1).optional(),
      timeZone: timeZone.optional(),
      title: title.optional(),
      description: description.nullish(),
      data: z.unknown().optional(),
      reason
    }),
    cancelEvent: z.strictObject({ eventId: id, reason }),
    listEvents: z
      .strictObject({ ...list, status: oneOrMore(z.enum(["scheduled", "cancelled"])).optional() })
      .default({}),
    listBookings: z
      .strictObject({
        ...list,
        eventId: id.optional(),
        status: oneOrMore(z.enum(["confirmed", "pending", "declined", "cancelled"])).optional(),
        additionalFields: dataFilter.optional()
      })
      .default({}),
    moveUser: z
      .strictObject({ fromUserId: id, toUserId: id })
      .refine(({ fromUserId, toUserId }) => fromUserId !== toUserId, "Name two different people."),
    removeUser: z.strictObject({ userId: id, orgId: id.optional() }),
    removePerson: z.strictObject({ id: z.string().trim().min(1).max(320).toLowerCase(), orgId: id.optional() }),
    removeOrganization: z.strictObject({ orgId: id })
  }
}

export type Inputs = ReturnType<typeof createInputs>
export type Parsed<Name extends keyof Inputs> = z.output<Inputs[Name]>
