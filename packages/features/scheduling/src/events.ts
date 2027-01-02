import { defineEvent, type EventDefinition, type OrgEventDefinition, type SubjectRef } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { DataOf, MaybeSchema } from "./data"
import { examples } from "./examples"
import type {
  Answer,
  Attendee,
  Booking,
  BookingEvent,
  BookingStatus,
  EndedBy,
  EventSeries,
  EventType,
  Host,
  Person,
  PersonInSeries,
  ProposedTime,
  Reminder,
  Schedule,
  ScheduledEvent
} from "./records"
import type { Reach } from "./seriesPeople"
import { schedulingSubjectTypes } from "./subjectTypes"

type Before = { previousStatus: BookingStatus | null }

/** Where a booking was before it moved. */
type BeforeMove = { previousEventId: string; previousStartTime: Date; previousEndTime: Date }

/** What each of scheduling's messages carries, as records with everything in them. */
export type Messages<TypeData extends MaybeSchema, Data extends MaybeSchema, Fields extends MaybeSchema> = {
  /** A host has to confirm it. Sent again each time whoever booked moves it. */
  "booking.requested": About<Data, Fields>
  /** `fromWaitlist` says whether a place came free for someone who was waiting. */
  "booking.confirmed": About<Data, Fields, Before> & { fromWaitlist: boolean }
  "booking.declined": About<Data, Fields, Before> & { reason: string | null; endedBy: EndedBy }
  "booking.cancelled": About<Data, Fields, Before> & { reason: string | null; endedBy: EndedBy }
  "booking.updated": About<Data, Fields> & { changed: string[]; reason: string | null }
  "booking.rescheduled": About<Data, Fields, BeforeMove> & { reason: string | null; rescheduledBy: EndedBy }
  "booking.rescheduleRequested": About<Data, Fields> & {
    answer: Answer
    comment: string | null
    proposedTime: ProposedTime | null
  }
  /** Someone waits for a place in what's full. */
  "waitlist.joined": AboutWaiting<Data, Fields>
  /** A place is held for them until `answerBy`, once they say yes. */
  "waitlist.offered": AboutWaiting<Data, Fields> & { answerBy: Date }
  /** They didn't confirm a place in time, or the waitlist closed. */
  "waitlist.expired": AboutWaiting<Data, Fields> & { endedBy: EndedBy }
  /** A host asked someone to come. */
  "attendee.invited": About<Data, Fields> & { comment: string | null }
  "attendee.answered": About<Data, Fields> & {
    answer: Answer
    comment: string | null
    proposedTime: ProposedTime | null
  }
  /** A host said who came. Only the people it changed for. */
  "attendance.marked": {
    event: ScheduledEvent<DataOf<Data>, DataOf<Fields>>
    attendees: Attendee<DataOf<Fields>>[]
  }
  "event.created": EventDetails<Data, Fields>
  "event.updated": EventDetails<Data, Fields> & {
    changed: string[]
    reason: string | null
    /** `null` for the first one, and when the place didn't change. */
    previousLocation: string | null
    /** `null` when what it uses didn't change. */
    previousResourceIds: string[] | null
    /** Who hosts it now and didn't, and who was taken off. */
    addedHosts: Host[]
    removedHosts: Host[]
  }
  "event.rescheduled": EventDetails<Data, Fields, { previousStartTime: Date; previousEndTime: Date }> & {
    reason: string | null
    rescheduledBy: EndedBy
  }
  "event.cancelled": EventDetails<Data, Fields, unknown, Before> & { reason: string | null; endedBy: EndedBy }
  "event.reminder": EventDetails<Data, Fields> & { reminder: Reminder }
  /** Something that repeats, with the dates it has at first. */
  "series.created": SeriesDetails<Data, Fields>
  /** More dates of it are on the calendar. */
  "series.extended": SeriesDetails<Data, Fields> & {
    /** What some of them go without, since it was taken or closed then. */
    missingResources: readonly { eventId: string; resourceId: string }[]
  }
  /** Dates of it changed together, or when it ends did. One date that changes is an `event.updated`. */
  "series.updated": Omit<SeriesDetails<Data, Fields>, "eventIds"> & {
    /** The dates it's about, and what changed on each. */
    events: {
      id: string
      startTime: Date
      endTime: Date
      /** Empty for a date that stays as it is, when only the series' end changed. */
      changed: string[]
      resourceIds: string[]
      /** `null` when what it uses didn't change. */
      previousResourceIds: string[] | null
    }[]
    /** What changed on any of them, or on the series. */
    changed: string[]
    reason: string | null
    /** `null` for the first one, and when the place didn't change. */
    previousLocation: string | null
    /** What the series used before, for its other dates. `null` when that didn't change. */
    previousResourceIds: string[] | null
    addedHosts: Host[]
    removedHosts: Host[]
  }
  "series.rescheduled": Omit<SeriesDetails<Data, Fields>, "eventIds"> & {
    events: { id: string; startTime: Date; endTime: Date; previousStartTime: Date; previousEndTime: Date }[]
    reason: string | null
    rescheduledBy: EndedBy
  }
  "series.cancelled": SeriesDetails<Data, Fields, Before> & { reason: string | null; endedBy: EndedBy }
  "eventType.created": { eventType: EventType<DataOf<TypeData>> }
  "eventType.updated": { eventType: EventType<DataOf<TypeData>>; changed: string[] }
  "schedule.created": { schedule: Schedule }
  "schedule.updated": { schedule: Schedule; changed: string[] }
  /** `orgId` is a location's organization, and `null` for a person's hours. */
  "schedule.removed": { scheduleId: string; userId: string | null; orgId: string | null }
  "eventType.removed": { eventTypeId: string; orgId: string }
  "event.removed": { eventId: string; orgId: string }
  "series.removed": { seriesId: string; orgId: string }
  "booking.removed": { bookingId: string; orgId: string }
  "user.removed": { userId: string; orgId: string | null }
  "person.removed": { id: string; orgId: string | null }
  "organization.removed": { orgId: string }
  /** One of scheduling's own timers. An app doesn't listen for it. */
  "event.due": { eventId: string; dueAt: Date }
  /** The same for a series, for when its next dates have to be on the calendar. */
  "series.due": { seriesId: string; dueAt: Date }
  /** Scheduling's own, for when a request's time is up. */
  "request.expire": { bookingId: string }
  /** The same for a place from the waitlist that's held for someone. */
  "offer.expire": { bookingId: string }
  /** Scheduling's own, for a waitlist that's too long to give everyone a place at once, or to tell them it closed. */
  "waitlist.continue": { eventIds: string[] } | { seriesId: string }
  /** Scheduling's own, for the people in a series that a change hasn't reached yet. */
  "change.continue": Reach
  /** Scheduling's own, for what's left of removing someone. */
  "removal.continue": { userId: string; orgId: string | null }
}

/** A booking, the events a message is about, and whoever booked. */
type About<Data extends MaybeSchema, Fields extends MaybeSchema, Previous = unknown> = {
  booking: Booking<DataOf<Fields>>
  events: (BookingEvent<DataOf<Data>> & Previous)[]
  people: Person<DataOf<Fields>>[]
}

/** Someone on a waitlist, and what they wait for. Whoever to tell is in the `booking`. */
type AboutWaiting<Data extends MaybeSchema, Fields extends MaybeSchema> = Omit<About<Data, Fields>, "people">

/** An event, and everyone to tell besides its hosts. */
type EventDetails<Data extends MaybeSchema, Fields extends MaybeSchema, Previous = unknown, PreviousPlace = unknown> = {
  event: ScheduledEvent<DataOf<Data>, DataOf<Fields>> & Previous
  people: (Person<DataOf<Fields>> & PreviousPlace)[]
}

/** A series, the dates of it that a message is about, and everyone to tell besides its hosts. */
type SeriesDetails<Data extends MaybeSchema, Fields extends MaybeSchema, PreviousPlace = unknown> = {
  series: EventSeries<DataOf<Data>>
  eventIds: string[]
  people: (PersonInSeries<DataOf<Fields>> & PreviousPlace)[]
}

/** What each message carries. Dates are ISO text, as messages are kept as JSON. */
export type SchedulingEventData<
  TypeData extends MaybeSchema = MaybeSchema,
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = {
  [Type in keyof Messages<TypeData, Data, Fields>]: Serialized<Messages<TypeData, Data, Fields>[Type]>
}

/** What a message is about when it says which organization that's in. */
type AboutInOrg = { booking: unknown } | { event: unknown } | { series: unknown } | { eventType: unknown }

export type SchedulingEvents<TypeData extends MaybeSchema, Data extends MaybeSchema, Fields extends MaybeSchema> = {
  [Type in keyof SchedulingEventData]: SchedulingEventData[Type] extends AboutInOrg
    ? OrgEventDefinition<SchedulingEventData<TypeData, Data, Fields>[Type]>
    : EventDefinition<SchedulingEventData<TypeData, Data, Fields>[Type]>
}

/** Whose a message is: the organization of what it's about. Everyone who works there may know of it. */
type InOrg = { id: string; orgId: string | null }

const toSubject = (kind: keyof typeof schedulingSubjectTypes, subjectId: string): SubjectRef => ({
  subjectType: schedulingSubjectTypes[kind],
  subjectId
})
const ofBooking = {
  getOrgId: ({ booking }: { booking: InOrg }) => booking.orgId,
  /** The booking and its event. One of many dates names their series and not each date, as a series' messages do. */
  getSubjects: ({
    booking,
    events
  }: {
    booking: InOrg
    events: readonly { id: string; seriesId: string | null }[]
  }) => {
    const seriesId = events.length > 1 ? events[0]?.seriesId : null
    return [
      toSubject("booking", booking.id),
      ...(seriesId ? [toSubject("series", seriesId)] : events.map(({ id }) => toSubject("event", id)))
    ]
  }
}
const ofEvent = {
  getOrgId: ({ event }: { event: InOrg }) => event.orgId,
  getSubjects: ({ event }: { event: InOrg }) => [toSubject("event", event.id)]
}
const ofSeries = {
  getOrgId: ({ series }: { series: InOrg }) => series.orgId,
  getSubjects: ({ series }: { series: InOrg }) => [toSubject("series", series.id)]
}
const ofEventType = {
  getOrgId: ({ eventType }: { eventType: InOrg }) => eventType.orgId,
  getSubjects: ({ eventType }: { eventType: InOrg }) => [toSubject("eventType", eventType.id)]
}

/** Every message, for an app whose own data isn't known. By name, so one that's missing here doesn't compile. */
const messages: SchedulingEvents<MaybeSchema, MaybeSchema, MaybeSchema> = {
  "booking.requested": defineEvent<SchedulingEventData["booking.requested"]>({
    ...ofBooking,
    example: examples["booking.requested"]
  }),
  "booking.confirmed": defineEvent<SchedulingEventData["booking.confirmed"]>({
    ...ofBooking,
    example: examples["booking.confirmed"]
  }),
  "booking.declined": defineEvent<SchedulingEventData["booking.declined"]>({
    ...ofBooking,
    example: examples["booking.declined"]
  }),
  "booking.cancelled": defineEvent<SchedulingEventData["booking.cancelled"]>({
    ...ofBooking,
    example: examples["booking.cancelled"]
  }),
  "booking.updated": defineEvent<SchedulingEventData["booking.updated"]>({
    ...ofBooking,
    example: examples["booking.updated"]
  }),
  "booking.rescheduled": defineEvent<SchedulingEventData["booking.rescheduled"]>({
    ...ofBooking,
    example: examples["booking.rescheduled"]
  }),
  "booking.rescheduleRequested": defineEvent<SchedulingEventData["booking.rescheduleRequested"]>({
    ...ofBooking,
    example: examples["booking.rescheduleRequested"]
  }),
  "waitlist.joined": defineEvent<SchedulingEventData["waitlist.joined"]>({
    ...ofBooking,
    example: examples["waitlist.joined"]
  }),
  "waitlist.offered": defineEvent<SchedulingEventData["waitlist.offered"]>({
    ...ofBooking,
    example: examples["waitlist.offered"]
  }),
  "waitlist.expired": defineEvent<SchedulingEventData["waitlist.expired"]>({
    ...ofBooking,
    example: examples["waitlist.expired"]
  }),
  "attendee.invited": defineEvent<SchedulingEventData["attendee.invited"]>({
    ...ofBooking,
    example: examples["attendee.invited"]
  }),
  "attendee.answered": defineEvent<SchedulingEventData["attendee.answered"]>({
    ...ofBooking,
    example: examples["attendee.answered"]
  }),
  "attendance.marked": defineEvent<SchedulingEventData["attendance.marked"]>({
    ...ofEvent,
    example: examples["attendance.marked"]
  }),
  "event.created": defineEvent<SchedulingEventData["event.created"]>({
    ...ofEvent,
    example: examples["event.created"]
  }),
  "event.updated": defineEvent<SchedulingEventData["event.updated"]>({
    ...ofEvent,
    example: examples["event.updated"]
  }),
  "event.rescheduled": defineEvent<SchedulingEventData["event.rescheduled"]>({
    ...ofEvent,
    example: examples["event.rescheduled"]
  }),
  "event.cancelled": defineEvent<SchedulingEventData["event.cancelled"]>({
    ...ofEvent,
    example: examples["event.cancelled"]
  }),
  "event.reminder": defineEvent<SchedulingEventData["event.reminder"]>({
    ...ofEvent,
    example: examples["event.reminder"]
  }),
  "series.created": defineEvent<SchedulingEventData["series.created"]>({
    ...ofSeries,
    example: examples["series.created"]
  }),
  "series.extended": defineEvent<SchedulingEventData["series.extended"]>({
    ...ofSeries,
    example: examples["series.extended"]
  }),
  "series.updated": defineEvent<SchedulingEventData["series.updated"]>({
    ...ofSeries,
    example: examples["series.updated"]
  }),
  "series.rescheduled": defineEvent<SchedulingEventData["series.rescheduled"]>({
    ...ofSeries,
    example: examples["series.rescheduled"]
  }),
  "series.cancelled": defineEvent<SchedulingEventData["series.cancelled"]>({
    ...ofSeries,
    example: examples["series.cancelled"]
  }),
  "eventType.created": defineEvent<SchedulingEventData["eventType.created"]>({
    ...ofEventType,
    example: examples["eventType.created"]
  }),
  "eventType.updated": defineEvent<SchedulingEventData["eventType.updated"]>({
    ...ofEventType,
    example: examples["eventType.updated"]
  }),
  "schedule.created": defineEvent(),
  "schedule.updated": defineEvent(),
  "schedule.removed": defineEvent(),
  "eventType.removed": defineEvent(),
  "event.removed": defineEvent(),
  "series.removed": defineEvent(),
  "booking.removed": defineEvent(),
  "user.removed": defineEvent(),
  "person.removed": defineEvent(),
  "organization.removed": defineEvent(),
  "event.due": defineEvent(),
  "series.due": defineEvent(),
  "request.expire": defineEvent(),
  "offer.expire": defineEvent(),
  "waitlist.continue": defineEvent(),
  "change.continue": defineEvent(),
  "removal.continue": defineEvent()
}

/**
 * Scheduling's messages, typed by the app's own schemas. Those about a booking, an event, a series or an event type say
 * which organization it's in.
 */
export function schedulingEvents<
  TypeData extends MaybeSchema,
  Data extends MaybeSchema,
  Fields extends MaybeSchema
>(): SchedulingEvents<TypeData, Data, Fields> {
  // Only the types of the app's own data differ.
  return messages as unknown as SchedulingEvents<TypeData, Data, Fields>
}

/** The messages as scheduling's own code sends them. It keeps the app's data without knowing its type. */
export type SentMessages = Messages<MaybeSchema, MaybeSchema, MaybeSchema>

/** The same as JSON. */
// oxlint-disable-next-line typescript/no-empty-interface -- A type would forget which data goes with a message's name.
export interface SentData extends SchedulingEventData {}

export const sentEvents = messages
export type SentEvents = typeof sentEvents
