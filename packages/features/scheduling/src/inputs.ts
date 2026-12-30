import { maxIdLength } from "better-apps"
import { z } from "zod"
import { largestPage, longestBreak, longestEvent, type SchedulingLimits } from "./limits.js"
import { addDays, datesBetween, isDate, isInCalendar, isTimeZone, localTimePattern, minutesOf } from "./localTime.js"
import type { BookingStatus, Reminder, Waitlist } from "./records.js"

// An id is whatever the app's identity provider or scheduling itself made.
const id = z.string().min(1).max(maxIdLength)
const title = z.string().trim().min(1).max(200)
const description = z.string().max(10_000)
const location = z.string().max(2000)
const personName = z.string().trim().min(1).max(200)
const email = z.string().trim().max(254).toLowerCase().pipe(z.email())
const timeZone = z.string().max(100).refine(isTimeZone, "Use a time zone such as Europe/London.")
/** A moment: a `Date`, or ISO text with its offset. Not coerced, or a number would pass for one. */
const moment = z.union(
  [z.date(), z.iso.datetime({ offset: true }).transform((text) => new Date(text))],
  "Use a date, or ISO text such as 2027-01-05T09:00:00Z."
)
/** A moment that something can be at. */
const eventTime = moment.refine(isInCalendar, "Use a date between the years 1000 and 9000.")
const localMoment = z.string().regex(localTimePattern, "Use a moment, or a local time such as 2027-01-12T18:00.")
const minutes = (most: number, least = 0) => z.int().min(least).max(most)
/** Five years, the furthest ahead anything here counts. */
const furthest = 5 * 366 * 24 * 60
/** The most that a call can name of something it only looks for. */
const mostNamed = 100
const oneOrMore = <Item extends z.ZodType<string>>(item: Item) =>
  z.union([item.transform((value) => [value]), z.array(item).max(mostNamed)])
const scalar = z.union([z.string().max(1000), z.number(), z.boolean()])
/**
 * A filter on an app's own data. An `undefined` in one is an error, so a value that's missing never finds everything.
 */
export const dataFilter = z.record(
  z.string().min(1).max(200),
  z.union([scalar.transform((value) => [value]), z.array(scalar).max(100)])
)

/** Whether nothing in a list has the same value for a field as another. */
const eachOnce =
  <Field extends string>(field: Field) =>
  (list: readonly { [Name in Field]: string }[]) =>
    new Set(list.map((one) => one[field])).size === list.length

const isForwards = ({ from, to }: { from: Date; to: Date }) => from < to
const whichWay = { message: "`to` has to be after `from`.", path: ["to"] }

/** An `RRULE` value. What it says is checked where it's read. */
const recurrence = z.string().trim().min(1).max(1000)

/** Which organization something is for, when the app's own server says so. */
const serverOrgId = id.nullish().meta({ serverOnly: true })
const isOrgOfLocation = ({
  userId,
  orgId
}: {
  userId?: string | null | undefined
  orgId?: string | null | undefined
}) => userId === null || orgId === undefined
const whoHasNoOrg = {
  message: "Someone has the same hours in every organization. Only a location is in one.",
  path: ["orgId"]
}
// Their types come from the app's own schemas, which leave no room for a comment, so the spec's text is here.
const metadata = z.unknown().optional().describe("The app's own data, as its schema takes it.")
const additionalFields = z.unknown().optional().describe("What the app's own form asks, as its schema takes it.")
const booking = { bookingId: id, key: z.string().max(200).optional() }
const page = {
  cursor: z.string().max(500).optional(),
  limit: z.int().min(1).max(largestPage).optional()
}

/** The checks for what the calls take. `usual` is the app's own waitlist, for what a call leaves out of one. */
export function createInputs(limits: SchedulingLimits, usual?: unknown) {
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
  const waitlistWith = (defaults: Waitlist) =>
    z.strictObject({
      size: z
        .int()
        .min(1)
        .max(limits.peoplePerWaitlist, `Up to ${limits.peoplePerWaitlist} people can wait for one event.`)
        .default(defaults.size),
      mustConfirm: z.boolean().default(defaults.mustConfirm),
      confirmWithin: minutes(furthest, 1).default(defaults.confirmWithin),
      closeBefore: minutes(furthest).default(defaults.closeBefore)
    })
  const builtIn = { size: limits.peoplePerWaitlist, mustConfirm: false, confirmWithin: 10, closeBefore: 60 }
  const waitlistDefaults = waitlistWith(builtIn)
  const waitlist = waitlistWith(waitlistDefaults.safeParse(usual ?? {}).data ?? builtIn)
  /** The settings that an event type and an event share, and that an app can have defaults for. */
  const sharedDefaults = {
    location: location.nullish(),
    durationMinutes: minutes(longestEvent, 1).optional(),
    capacity: z
      .int()
      .min(1)
      .max(limits.peoplePerEvent, `One event can have up to ${limits.peoplePerEvent} people.`)
      .nullish(),
    requiresConfirmation: z.boolean().optional(),
    confirmWithin: minutes(furthest, 1).nullish(),
    minimumBookingNotice: minutes(furthest).optional(),
    minimumRescheduleNotice: minutes(furthest).optional(),
    minimumCancellationNotice: minutes(furthest).optional(),
    disableRescheduling: z.boolean().optional(),
    disableCancelling: z.boolean().optional(),
    reminders: z
      .array(reminder)
      .max(limits.remindersPerEvent, `An event can have up to ${limits.remindersPerEvent} reminders.`)
      .transform((list): Reminder[] => list)
      .optional(),
    isPublic: z.boolean().optional(),
    showAttendees: z.boolean().optional(),
    isLocationPublic: z.boolean().optional(),
    hideHostEmail: z.boolean().optional()
  }
  /** The settings of an event type that an app can have a default for. */
  const eventTypeDefaults = {
    ...sharedDefaults,
    availabilityMethod: z.enum(["collective", "maxAvailability", "maxFairness"]).optional(),
    intervalMinutes: minutes(longestEvent, 1).nullish(),
    bufferBefore: minutes(longestBreak).optional(),
    bufferAfter: minutes(longestBreak).optional(),
    availableDaysInFuture: z.int().min(1).max(1830).optional(),
    maxPerDay: z.int().min(1).max(1000).nullish(),
    hours: hours.nullish(),
    maxOccurrences: z
      .int()
      .min(1)
      .max(limits.datesPerSeries, `One booking can have up to ${limits.datesPerSeries} dates.`)
      .optional()
  }
  const resources = z
    .array(id)
    .max(limits.resourcesPerEvent, `One event can use up to ${limits.resourcesPerEvent} resources.`)
    .transform((ids) => [...new Set(ids)].sort())
  const resourceIds = resources.optional()
  const resourcesByDate = z
    .array(z.strictObject({ date, resourceIds: resources }))
    .max(limits.datesPerSeries, `One call can name up to ${limits.datesPerSeries} dates.`)
    .refine(eachOnce("date"), "Name each date once.")
    .optional()
  const eventType = {
    ...eventTypeDefaults,
    title,
    scheduleId: id.nullish(),
    resourceIds,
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
      .refine(eachOnce("userId"), "Name each host once.")
      .optional(),
    recurrence: recurrence.nullish(),
    opensAt: moment.nullish(),
    closesAt: moment.nullish(),
    isPaused: z.boolean().optional(),
    metadata
  }
  const allowConflicts = z.boolean().optional()
  /** What an event is, for the call that makes one and the one that changes it. */
  const event = {
    ...sharedDefaults,
    waitlist: waitlist.nullish(),
    title,
    description: description.nullish(),
    hosts: z
      .array(z.strictObject({ userId: id }))
      .min(1, "An event needs a host.")
      .max(limits.hostsPerEvent, `Up to ${limits.hostsPerEvent} hosts can attend one event.`)
      .refine(eachOnce("userId"), "Name each host once.")
      .optional(),
    resourceIds,
    allowConflicts,
    startTime: z.union([eventTime, localMoment]),
    timeZone: timeZone.optional(),
    opensAt: moment.nullish(),
    closesAt: moment.nullish(),
    metadata
  }
  const reason = note.optional()
  const proposedTime = z.strictObject({ startTime: eventTime, endTime: eventTime.optional() }).optional()
  const answer = {
    answer: z.enum(["yes", "no", "maybe"]),
    comment: note.optional(),
    proposedTime,
    timeZone: timeZone.optional()
  }
  const person = z.union([
    z.strictObject({ userId: id }),
    z.strictObject({ name: personName, email: email.optional() })
  ])
  const added = { timeZone: timeZone.optional(), additionalFields }
  // Nobody is picked yet when a page sends an empty list.
  const attendeeIds = z
    .array(id)
    .max(limits.peoplePerSearch, `One call can be about up to ${limits.peoplePerSearch} people.`)
    .transform((ids) => (ids.length === 0 ? undefined : [...new Set(ids)]))
    .optional()
  /** `none` finds whoever hasn't answered an invitation or an offered place. An address carries it as a list of one. */
  const answered = z
    .union([
      z.literal("none"),
      z.tuple([z.literal("none")]).transform(() => "none" as const),
      oneOrMore(z.enum(["yes", "no", "maybe"]))
    ])
    .optional()
  const eventStatus = oneOrMore(z.enum(["scheduled", "cancelled"])).optional()
  const invited = z
    .array(z.union([z.strictObject({ userId: id }), z.strictObject({ name: personName.optional(), email })]))
    .min(1, "Name someone to invite.")
    .max(limits.peoplePerCall, `One call can invite up to ${limits.peoplePerCall} people.`)
  const attendeeStatus = z.enum([
    "confirmed",
    "offered",
    "pending",
    "waitlisted",
    "invited",
    "declined",
    "cancelled"
  ] satisfies readonly BookingStatus[])
  const list = {
    ...page,
    from: moment.optional(),
    to: moment.optional(),
    search: z.string().trim().max(200).optional(),
    metadata: dataFilter.optional(),
    hostId: oneOrMore(id).optional(),
    eventTypeId: oneOrMore(id).optional(),
    hasEventType: z.boolean().optional(),
    seriesId: oneOrMore(id).optional(),
    resourceId: oneOrMore(id).optional(),
    mine: z.boolean().optional(),
    updatedAfter: moment.optional(),
    orgId: id.optional(),
    sort: z.literal("startTime").optional(),
    direction: z.enum(["asc", "desc"]).optional()
  }

  return {
    eventTypeDefaults: z.strictObject(eventTypeDefaults),
    eventDefaults: z.strictObject({ ...sharedDefaults, waitlist: waitlistDefaults.nullish() }),
    listSchedules: z
      .strictObject({ userId: id.nullish(), orgId: serverOrgId })
      .refine(isOrgOfLocation, whoHasNoOrg)
      .default({}),
    schedule: z.strictObject({ scheduleId: id }),
    createSchedule: z
      .strictObject({
        ...schedule,
        isDefault: z.boolean().optional(),
        userId: id.nullish(),
        orgId: serverOrgId
      })
      .refine(({ userId, isDefault }) => userId === null || isDefault !== undefined, {
        message: "Say whether it's their default schedule.",
        path: ["isDefault"]
      })
      .refine(isOrgOfLocation, whoHasNoOrg),
    updateSchedule: z.strictObject({ ...z.object(schedule).partial().shape, scheduleId: id }),
    listEventTypes: z
      .strictObject({
        ...page,
        isArchived: z.boolean().optional(),
        resourceId: oneOrMore(id).optional(),
        orgId: id.optional()
      })
      .default({}),
    eventType: z.strictObject({ eventTypeId: id }),
    createEventType: z.strictObject({ ...eventType, orgId: serverOrgId }),
    updateEventType: z.strictObject({
      ...z.object(eventType).partial().shape,
      eventTypeId: id,
      isArchived: z.boolean().optional()
    }),
    getAvailability: z
      .strictObject({
        // Its limit is checked below, where it gets a message of its own, and is only noted here for the spec.
        eventTypeId: z.union([id, z.array(id).min(1).meta({ maxItems: limits.eventTypesPerSearch })]).optional(),
        userIds: z
          .array(id)
          .min(1)
          .max(limits.peoplePerSearch, `One call can ask about up to ${limits.peoplePerSearch} people.`)
          .optional(),
        resourceIds,
        durationMinutes: minutes(longestEvent, 1).optional(),
        from: eventTime,
        to: eventTime,
        hostId: id.optional(),
        attendeeIds,
        bookingId: id.optional(),
        eventId: id.optional(),
        key: booking.key
      })
      .refine(({ eventTypeId, userIds }) => eventTypeId === undefined || userIds === undefined, {
        message: "Ask about either an `eventTypeId` or some `userIds`.",
        path: ["eventTypeId"]
      })
      .refine(
        ({ eventTypeId, userIds, resourceIds: asked = [] }) =>
          eventTypeId !== undefined || userIds !== undefined || asked.length > 0,
        { message: "Ask about an `eventTypeId`, or some `userIds` or `resourceIds`.", path: ["eventTypeId"] }
      )
      .refine(({ eventTypeId, durationMinutes }) => eventTypeId === undefined || durationMinutes === undefined, {
        message: "An event type has its own length.",
        path: ["durationMinutes"]
      })
      .refine(
        ({ eventTypeId, hostId, attendeeIds: others, bookingId, eventId, key }) =>
          eventTypeId !== undefined || [hostId, others, bookingId, eventId, key].every((value) => value === undefined),
        { message: "Someone's own time isn't about a host or a booking.", path: ["userIds"] }
      )
      .refine(({ resourceIds: asked, bookingId }) => asked === undefined || bookingId === undefined, {
        message: "A booking that moves keeps its resources.",
        path: ["resourceIds"]
      })
      .refine(({ attendeeIds: others, bookingId }) => others === undefined || bookingId === undefined, {
        message: "A booking that moves takes the people in it along.",
        path: ["attendeeIds"]
      })
      .refine(({ eventTypeId }) => !Array.isArray(eventTypeId) || eventTypeId.length <= limits.eventTypesPerSearch, {
        message: `One call can ask about up to ${limits.eventTypesPerSearch} event types.`,
        path: ["eventTypeId"]
      })
      .refine(isForwards, whichWay)
      .refine(({ from, to }) => to.getTime() - from.getTime() <= (limits.daysPerSearch + 1) * 86_400_000, {
        message: `One call can ask about up to ${limits.daysPerSearch} days.`,
        path: ["to"]
      }),
    listBusyTimes: z
      .strictObject({
        resourceIds: z
          .array(id)
          .min(1, "Name a resource.")
          .max(mostNamed, `One call can ask about up to ${mostNamed} resources.`)
          .transform((ids) => [...new Set(ids)]),
        from: eventTime,
        to: eventTime,
        cursor: page.cursor
      })
      .refine(isForwards, whichWay),
    book: z
      .strictObject({
        eventTypeId: id.optional(),
        eventId: id.optional(),
        seriesId: id.optional(),
        startTime: eventTime.optional(),
        skipTaken: z.boolean().optional(),
        recurrenceCount: z.int().min(1).optional(),
        hostId: id.optional(),
        resourceIds,
        attendeeIds,
        name: personName.optional(),
        email: email.optional(),
        timeZone: timeZone.optional(),
        person: person.optional(),
        additionalFields,
        waitlist: z.boolean().optional(),
        allowConflicts,
        idempotencyKey: z.string().min(16, "Use a random key, such as a UUID.").max(200).optional()
      })
      .refine(
        ({ eventTypeId, eventId, seriesId }) =>
          [eventTypeId, eventId, seriesId].filter((value) => value !== undefined).length === 1,
        { message: "Book one of an `eventTypeId`, an `eventId` and a `seriesId`.", path: ["eventTypeId"] }
      )
      .refine(({ eventTypeId, startTime }) => eventTypeId === undefined || startTime !== undefined, {
        message: "Say which slot with its `startTime`.",
        path: ["startTime"]
      })
      .refine(({ seriesId, startTime }) => seriesId === undefined || startTime === undefined, {
        message: "This books every date that's left. To book one of them, use its `eventId`.",
        path: ["startTime"]
      })
      .refine(
        ({ eventTypeId, hostId, attendeeIds: others }) =>
          eventTypeId !== undefined || (hostId === undefined && others === undefined),
        { message: "An event already has its hosts. To add others, invite them.", path: ["eventId"] }
      )
      .refine(({ eventTypeId, resourceIds: asked }) => eventTypeId !== undefined || asked === undefined, {
        message: "An event already has its resources. To change them, update the event.",
        path: ["resourceIds"]
      })
      .refine(({ eventTypeId, recurrenceCount }) => eventTypeId !== undefined || recurrenceCount === undefined, {
        message: "Only an open slot of an `eventTypeId` can be booked several times over.",
        path: ["recurrenceCount"]
      })
      .refine(({ eventTypeId, waitlist: isWaiting }) => eventTypeId === undefined || isWaiting !== true, {
        message: "Only an event that a host makes can have a waitlist.",
        path: ["waitlist"]
      }),
    getBooking: z.strictObject(booking),
    updateBooking: z.strictObject({
      ...booking,
      name: personName.optional(),
      email: email.optional(),
      timeZone: timeZone.optional(),
      additionalFields
    }),
    rescheduleBooking: z
      .strictObject({
        ...booking,
        eventId: id,
        toEventId: id.optional(),
        startTime: eventTime.optional(),
        reason,
        allowConflicts
      })
      .refine(({ toEventId, startTime }) => toEventId !== undefined || startTime !== undefined, {
        message: "Say when with a `startTime`, or which date of a series with its `toEventId`.",
        path: ["startTime"]
      }),
    requestReschedule: z.strictObject({
      bookingId: id,
      eventId: id,
      answer: z.enum(["yes", "no", "maybe"]),
      comment: note.optional(),
      proposedTime
    }),
    cancelBooking: z.strictObject({ ...booking, fromEventId: id.optional(), reason }),
    cancelBookingEvent: z.strictObject({ ...booking, eventId: id, reason }),
    answerBookingEvent: z.strictObject({ ...booking, ...answer, eventId: id }),
    answerInvitation: z.strictObject({ ...booking, ...answer }),
    answerRequest: z
      .strictObject({ bookingId: id, requestId: id, status: z.enum(["confirmed", "declined"]), reason })
      .refine(({ status, reason: typed }) => status === "declined" || typed === undefined, {
        message: "A `reason` is for declining.",
        path: ["reason"]
      }),
    promoteBooking: z.strictObject({ bookingId: id }),
    promoteBookingEvent: z.strictObject({ bookingId: id, eventId: id }),
    getBookingKeys: z.strictObject({
      bookingIds: z.array(id).max(limits.peoplePerCall, `One call can ask for up to ${limits.peoplePerCall} keys.`)
    }),
    getEvent: z.strictObject({ eventId: id }),
    createEvent: z.strictObject({
      ...event,
      recurrence: recurrence.optional(),
      excludedDates: z
        .array(date)
        .max(limits.datesPerSeries, `A series can leave out up to ${limits.datesPerSeries} dates.`)
        .transform((dates) => [...new Set(dates)].sort())
        .optional(),
      resourcesByDate,
      bookedAsWhole: z.boolean().optional(),
      orgId: serverOrgId
    }),
    updateEvent: z.strictObject({
      ...z.object(event).partial().shape,
      eventId: id,
      status: z.literal("scheduled", "To cancel an event, use cancelEvent.").optional(),
      reason
    }),
    cancelEvent: z.strictObject({ eventId: id, reason }),
    invite: z.strictObject({ eventId: id, people: invited, comment: note.optional() }),
    listAttendees: z.strictObject({
      ...page,
      eventId: id,
      key: booking.key,
      status: oneOrMore(attendeeStatus).optional(),
      answer: answered,
      attended: z.union([z.boolean(), z.literal("none")]).optional(),
      search: z.string().trim().max(200).optional()
    }),
    markAttendance: z.strictObject({
      eventId: id,
      attendees: z
        .array(z.strictObject({ bookingId: id, attended: z.boolean().nullable() }))
        .min(1, "Name someone to mark.")
        .max(limits.peoplePerCall, `One call can mark up to ${limits.peoplePerCall} people.`)
        .refine(eachOnce("bookingId"), "Mark each person once.")
    }),
    listEvents: z.strictObject({ ...list, status: eventStatus }).default({}),
    listSeries: z.strictObject({ ...list, status: eventStatus }).default({}),
    getSeries: z.strictObject({ seriesId: id }),
    updateSeries: z.strictObject({
      ...z.object(event).partial().shape,
      seriesId: id,
      fromEventId: id.optional(),
      recurrence: recurrence.optional(),
      resourcesByDate,
      reason
    }),
    cancelSeries: z.strictObject({ seriesId: id, fromEventId: id.optional(), reason }),
    inviteToSeries: z.strictObject({
      seriesId: id,
      fromEventId: id.optional(),
      people: invited,
      comment: note.optional()
    }),
    listSeriesAttendees: z.strictObject({
      ...page,
      seriesId: id,
      status: oneOrMore(attendeeStatus).optional(),
      answer: answered,
      search: z.string().trim().max(200).optional()
    }),
    addSeriesAttendees: z.strictObject({
      seriesId: id,
      people: z
        .array(
          z.union([
            z.strictObject({ userId: id, ...added }),
            z
              .strictObject({ name: personName.nullish(), email: email.nullish(), ...added })
              .refine((one) => Boolean(one.name ?? one.email), "Give a name or an email address.")
          ])
        )
        .min(1, "Name someone to add.")
        .max(limits.peoplePerCall, `One call can add up to ${limits.peoplePerCall} people.`)
    }),
    listBookings: z
      .strictObject({
        ...list,
        eventId: id.optional(),
        status: oneOrMore(attendeeStatus).optional(),
        answer: answered,
        additionalFields: dataFilter.optional()
      })
      .default({}),
    createResource: z.strictObject({ scheduleId: id.nullish(), orgId: id.nullish() }).default({}),
    updateResource: z.strictObject({ resourceId: id, scheduleId: id.nullable() }),
    deleteResource: z.strictObject({ resourceId: id }),
    moveUser: z
      .strictObject({ fromUserId: id, toUserId: id })
      .refine(({ fromUserId, toUserId }) => fromUserId !== toUserId, "Name two different people."),
    removeUser: z.strictObject({ userId: id, orgId: id.optional() }),
    removePerson: z.strictObject({ id: z.string().trim().min(1).max(254).toLowerCase(), orgId: id.optional() }),
    removeOrganization: z.strictObject({ orgId: id })
  }
}

export type Inputs = ReturnType<typeof createInputs>
export type Parsed<Name extends keyof Inputs> = z.output<Inputs[Name]>
