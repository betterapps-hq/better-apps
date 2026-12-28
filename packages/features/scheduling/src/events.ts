import { defineEvent, type EventDefinition } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { DataOf, MaybeSchema } from "./data.js"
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
} from "./records.js"
import type { Reach } from "./seriesPeople.js"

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
  "event.created": AboutEvent<Data, Fields>
  "event.updated": AboutEvent<Data, Fields> & {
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
  "event.rescheduled": AboutEvent<Data, Fields, { previousStartTime: Date; previousEndTime: Date }> & {
    reason: string | null
    rescheduledBy: EndedBy
  }
  "event.cancelled": AboutEvent<Data, Fields, unknown, Before> & { reason: string | null; endedBy: EndedBy }
  "event.reminder": AboutEvent<Data, Fields> & { reminder: Reminder }
  /** Something that repeats, with the dates it has at first. */
  "series.created": AboutSeries<Data, Fields>
  /** More dates of it are on the calendar. */
  "series.extended": AboutSeries<Data, Fields> & {
    /** What some of them go without, since it was taken or closed then. */
    missingResources: readonly { eventId: string; resourceId: string }[]
  }
  /** Dates of it changed together, or when it ends did. One date that changes is an `event.updated`. */
  "series.updated": Omit<AboutSeries<Data, Fields>, "eventIds"> & {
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
  "series.rescheduled": Omit<AboutSeries<Data, Fields>, "eventIds"> & {
    events: { id: string; startTime: Date; endTime: Date; previousStartTime: Date; previousEndTime: Date }[]
    reason: string | null
    rescheduledBy: EndedBy
  }
  "series.cancelled": AboutSeries<Data, Fields, Before> & { reason: string | null; endedBy: EndedBy }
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
type AboutEvent<Data extends MaybeSchema, Fields extends MaybeSchema, Previous = unknown, PreviousPlace = unknown> = {
  event: ScheduledEvent<DataOf<Data>, DataOf<Fields>> & Previous
  people: (Person<DataOf<Fields>> & PreviousPlace)[]
}

/** A series, the dates of it that a message is about, and everyone to tell besides its hosts. */
type AboutSeries<Data extends MaybeSchema, Fields extends MaybeSchema, PreviousPlace = unknown> = {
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

export type SchedulingEvents<TypeData extends MaybeSchema, Data extends MaybeSchema, Fields extends MaybeSchema> = {
  [Type in keyof SchedulingEventData]: EventDefinition<SchedulingEventData<TypeData, Data, Fields>[Type]>
}

// By name, so a message that's missing here doesn't compile.
const types: { [Type in keyof SchedulingEventData]: true } = {
  "booking.requested": true,
  "booking.confirmed": true,
  "booking.declined": true,
  "booking.cancelled": true,
  "booking.updated": true,
  "booking.rescheduled": true,
  "booking.rescheduleRequested": true,
  "waitlist.joined": true,
  "waitlist.offered": true,
  "waitlist.expired": true,
  "attendee.invited": true,
  "attendee.answered": true,
  "attendance.marked": true,
  "event.created": true,
  "event.updated": true,
  "event.rescheduled": true,
  "event.cancelled": true,
  "event.reminder": true,
  "series.created": true,
  "series.extended": true,
  "series.updated": true,
  "series.rescheduled": true,
  "series.cancelled": true,
  "eventType.created": true,
  "eventType.updated": true,
  "schedule.created": true,
  "schedule.updated": true,
  "schedule.removed": true,
  "eventType.removed": true,
  "event.removed": true,
  "series.removed": true,
  "booking.removed": true,
  "user.removed": true,
  "person.removed": true,
  "organization.removed": true,
  "event.due": true,
  "series.due": true,
  "request.expire": true,
  "offer.expire": true,
  "waitlist.continue": true,
  "change.continue": true,
  "removal.continue": true
}

/** Scheduling's messages, typed by the app's own schemas. */
export function schedulingEvents<
  TypeData extends MaybeSchema,
  Data extends MaybeSchema,
  Fields extends MaybeSchema
>(): SchedulingEvents<TypeData, Data, Fields> {
  return Object.fromEntries(Object.keys(types).map((type) => [type, defineEvent()])) as unknown as SchedulingEvents<
    TypeData,
    Data,
    Fields
  >
}

/** The messages as scheduling's own code sends them. It keeps the app's data without knowing its type. */
export type SentMessages = Messages<MaybeSchema, MaybeSchema, MaybeSchema>

/** The same as JSON. */
// oxlint-disable-next-line typescript/no-empty-interface -- A type would forget which data goes with a message's name.
export interface SentData extends SchedulingEventData {}

export const sentEvents = schedulingEvents<MaybeSchema, MaybeSchema, MaybeSchema>()
export type SentEvents = typeof sentEvents
