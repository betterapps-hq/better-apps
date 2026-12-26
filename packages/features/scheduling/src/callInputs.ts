// What the calls take. `Time` is a `Date` or ISO text for a caller, and a `Date` for a before hook.
import type { DataFilter, MaybeSchema, OneOrMore } from "./data.js"
import type {
  Answer,
  AvailabilityMethod,
  BookingStatus,
  DateOverride,
  EventStatus,
  Reminder,
  Waitlist,
  WeeklyHours
} from "./records.js"

/** A moment, as a `Date` or ISO text. */
export type When = Date | string

type HoursInput = {
  name: string
  timeZone: string
  hours: WeeklyHours
  overrides?: readonly DateOverride[] | undefined
}

/** A person's hours. */
export type PersonScheduleInput = HoursInput & {
  /** Whose hours they are. The caller's own, unless it's given. */
  userId?: string | undefined
  /** Whether event types use it unless they name another. Someone has one default at most. */
  isDefault: boolean
  /** The most they host in a day, of everything. It only counts on their default schedule. */
  maxPerDay?: number | null | undefined
  orgId?: undefined
}

/** When a location is open. */
export type LocationScheduleInput = HoursInput & {
  userId: null
  /** Which organization it's in. Only for the app's own server code. */
  orgId?: string | null | undefined
  isDefault?: false | undefined
  maxPerDay?: null | undefined
}

export type CreateScheduleInput = PersonScheduleInput | LocationScheduleInput

/** `isDefault` and `maxPerDay` are about a person, so a location's hours have neither. */
export type UpdateScheduleInput = { scheduleId: string } & Partial<Omit<PersonScheduleInput, "userId" | "orgId">>

export type EventTypeHostInput = {
  userId: string
  /** The schedule they're booked by. Their default one, unless it's given. */
  scheduleId?: string | null | undefined
  /** Whether they attend every time, next to one of the others. */
  isFixed?: boolean | undefined
  /** One host from each group attends. */
  group?: string | null | undefined
}

type EventTypeInput<Time> = {
  title: string
  description?: string | null | undefined
  /** Who hosts. Whoever makes it, unless it's given. */
  hosts?: readonly EventTypeHostInput[] | undefined
  /** How its hosts share the bookings. One of them attends, unless it's given. */
  availabilityMethod?: AvailabilityMethod | undefined
  location?: string | null | undefined
  /** The hours of the location it's at. A slot has to be inside those too. */
  scheduleId?: string | null | undefined
  /** What each event that's booked from it uses, such as a room. A slot is only open when all of it is free. */
  resourceIds?: readonly string[] | undefined
  durationMinutes?: number | undefined
  intervalMinutes?: number | null | undefined
  bufferBefore?: number | undefined
  bufferAfter?: number | undefined
  minimumBookingNotice?: number | undefined
  availableDaysInFuture?: number | undefined
  maxPerDay?: number | null | undefined
  hours?: WeeklyHours | null | undefined
  /** How someone's own appointments repeat, by an `RRULE` with no end, such as `FREQ=WEEKLY`. */
  recurrence?: string | null | undefined
  /** How many dates someone can book at once, when it has a `recurrence`. */
  maxOccurrences?: number | undefined
  opensAt?: Time | null | undefined
  closesAt?: Time | null | undefined
  /** The most people at one time. Each time is for one booking, unless it's given. */
  capacity?: number | null | undefined
  /** Whether a booking waits for a host to say yes. */
  requiresConfirmation?: boolean | undefined
  /** The minutes a host has to answer. Until the start, unless it's given. */
  confirmWithin?: number | null | undefined
  minimumRescheduleNotice?: number | undefined
  minimumCancellationNotice?: number | undefined
  disableRescheduling?: boolean | undefined
  disableCancelling?: boolean | undefined
  reminders?: readonly Reminder[] | undefined
  isPublic?: boolean | undefined
  /** Whether the people in one see each other's names. */
  showAttendees?: boolean | undefined
  /** Whether everyone who can see it sees its `location` before they book. */
  isLocationPublic?: boolean | undefined
  isPaused?: boolean | undefined
  hideHostEmail?: boolean | undefined
}

export type CreateEventTypeInput<Data = { data?: Record<string, unknown> }, Time = When> = EventTypeInput<Time> &
  Data & {
    /** Which organization it's for. Only for the app's own server code. */
    orgId?: string | null | undefined
  }

export type UpdateEventTypeInput<Data = { data?: Record<string, unknown> }, Time = When> = {
  eventTypeId: string
  isArchived?: boolean | undefined
} & Partial<EventTypeInput<Time> & Data>

/** One page of a longer list. */
export type PageInput = {
  cursor?: string | undefined
  /** 50 by default, at most 100. */
  limit?: number | undefined
}

export type ListEventTypesInput = PageInput & { isArchived?: boolean | undefined; orgId?: string | undefined }

/** When people can book an event type. */
export type EventTypeTimesInput<Time = When> = {
  /** One event type, or a list of them. */
  eventTypeId: string | readonly string[]
  userIds?: undefined
  durationMinutes?: undefined
  from: Time
  to: Time
  /** Only the slots this host would take. For hosts and managers. */
  hostId?: string | undefined
  /** Other resources than the event type's own, such as another room. For hosts and managers. */
  resourceIds?: readonly string[] | undefined
  /** Members of the organization who come along, and who all have to be free. */
  attendeeIds?: readonly string[] | undefined
  /** The booking that moves, so its own time doesn't block it. */
  bookingId?: string | undefined
  /** Which of its dates moves, when it has several. */
  eventId?: string | undefined
  key?: string | undefined
}

/**
 * When people and resources are free: one, or several that all are. For themselves and the members of their
 * organization.
 */
export type PeopleTimesInput<Time = When> = (
  | { userIds: readonly string[]; resourceIds?: readonly string[] | undefined }
  | { userIds?: undefined; resourceIds: readonly string[] }
) & {
  eventTypeId?: undefined
  hostId?: undefined
  attendeeIds?: undefined
  bookingId?: undefined
  eventId?: undefined
  key?: undefined
  from: Time
  to: Time
  /** How long each slot is. Without it, each is as long as they're all free. */
  durationMinutes?: number | undefined
}

export type GetAvailabilityInput<Time = When> = EventTypeTimesInput<Time> | PeopleTimesInput<Time>

/** Someone else to book for: a member of the organization, or anyone by name. */
export type PersonInput =
  | { userId: string; name?: undefined; email?: undefined }
  | { userId?: undefined; name: string; email?: string | undefined }

type OpenSlot<Time> = {
  eventTypeId: string
  eventId?: undefined
  seriesId?: undefined
  startTime: Time
  hostId?: string | undefined
  /** Other resources than the event type's own, such as another room. For hosts, managers and server code. */
  resourceIds?: readonly string[] | undefined
  /** Members of the organization who come along. Each of them gets a booking of their own. */
  attendeeIds?: readonly string[] | undefined
  /** How many times over, when the event type has a `recurrence`. `startTime` is the first. */
  recurrenceCount?: number | undefined
}

type PlaceInEvent<Time> = {
  eventId: string
  eventTypeId?: undefined
  seriesId?: undefined
  /** The start that was shown, so nobody signs up for a time they haven't seen. */
  startTime?: Time | undefined
  hostId?: undefined
  resourceIds?: undefined
  attendeeIds?: undefined
  recurrenceCount?: undefined
}

type EveryDate = {
  seriesId: string
  eventTypeId?: undefined
  eventId?: undefined
  startTime?: undefined
  hostId?: undefined
  resourceIds?: undefined
  attendeeIds?: undefined
  recurrenceCount?: undefined
}

/**
 * Books an open slot of an event type, a place in an event that's on the calendar, or every date of a series that's
 * left.
 */
export type BookInput<Fields = { additionalFields?: Record<string, unknown> }, Time = When> = (
  | OpenSlot<Time>
  | PlaceInEvent<Time>
  | EveryDate
) & {
  /** Books the other dates when some are taken or full. Without it, nothing is booked then. */
  skipTaken?: boolean | undefined
  /** What a signed-in person's provider has, unless it's typed. Someone without an account has to type both. */
  name?: string | undefined
  email?: string | undefined
  timeZone?: string | undefined
  /** Books for someone else. For hosts, managers and server code. */
  person?: PersonInput | undefined
  /** Waits for a place in what's full. Without it, nobody joins a waitlist. */
  waitlist?: boolean | undefined
  /** Books over whatever is in the way, and past the seats. For hosts, managers and server code. */
  allowConflicts?: boolean | undefined
  /** Sent twice with the same one, it's booked once. */
  idempotencyKey?: string | undefined
} & Fields

/** Someone without an account opens their booking with its `key`. */
export type BookingRef = { bookingId: string; key?: string | undefined }

export type UpdateBookingInput<Fields = { additionalFields?: Record<string, unknown> }> = BookingRef & {
  name?: string | undefined
  email?: string | undefined
  timeZone?: string | undefined
} & Partial<Fields>

/** Where a date moves to: another open slot, or another date of the same series, with the start that was shown. */
export type NewTime<Time = When> =
  | { startTime: Time; toEventId?: undefined }
  | { toEventId: string; startTime?: Time | undefined }

export type RescheduleBookingInput<Time = When> = BookingRef & {
  /** The date that moves, also when there's only one. */
  eventId: string
  reason?: string | undefined
  allowConflicts?: boolean | undefined
} & NewTime<Time>

export type RequestRescheduleInput<Time = When> = {
  bookingId: string
  eventId: string
  /** `maybe` keeps the old time meanwhile, `no` frees it, and `yes` takes back a `maybe`. */
  answer: Answer
  comment?: string | undefined
  proposedTime?: { startTime: Time; endTime?: Time | undefined } | undefined
}

export type CancelBookingInput = BookingRef & {
  /** Only this date and the later ones. Every date, unless it's given. */
  fromEventId?: string | undefined
  reason?: string | undefined
}

/** The same for one date. */
export type CancelBookingEventInput = BookingRef & { eventId: string; reason?: string | undefined }

export type AnswerInvitationInput<Time = When> = BookingRef & {
  answer: Answer
  comment?: string | undefined
  /** Another time they'd like, with a `maybe` or a `no`. It's as long as the event unless it has an `endTime`. */
  proposedTime?: { startTime: Time; endTime?: Time | undefined } | undefined
  timeZone?: string | undefined
}

/** The same for one date. Someone who booked it can say `yes`, which keeps the time when a host asked for another. */
export type AnswerBookingEventInput<Time = When> = AnswerInvitationInput<Time> & { eventId: string }

export type AnswerRequestInput = {
  bookingId: string
  /** The one on the booking when it was shown, so nobody says yes to a time they haven't seen. */
  requestId: string
  status: "confirmed" | "declined"
  /** Why it was declined. */
  reason?: string | undefined
}

/** How people wait for a place. What's left out is the app's default. */
export type WaitlistInput = { [Setting in keyof Waitlist]?: Waitlist[Setting] | undefined }

/** Gives someone on the waitlist a place on every date they're waiting for, or in the series booked as a whole. */
export type PromoteBookingInput = { bookingId: string }

/** The same for one date. */
export type PromoteBookingEventInput = PromoteBookingInput & { eventId: string }

type EventInput<Time> = {
  title: string
  /** A moment, or local time such as `2027-01-12T18:00`, which is read in the event's `timeZone`. */
  startTime: Time
  /** Who hosts it. */
  hosts?: readonly { userId: string }[] | undefined
  durationMinutes?: number | undefined
  /** The first host's own, unless it's given. */
  timeZone?: string | undefined
  description?: string | null | undefined
  location?: string | null | undefined
  /** What it uses, such as a room. One that's taken or closed then is refused. */
  resourceIds?: readonly string[] | undefined
  /** Uses those also when they're taken or closed. The answer's `overlaps` says what's in the way. */
  allowConflicts?: boolean | undefined
  /** The most people it takes. */
  capacity?: number | null | undefined
  /** Lets people wait for a place when it's full. They can't, unless it's given. */
  waitlist?: WaitlistInput | null | undefined
  /** When people can sign up. */
  opensAt?: Time | null | undefined
  closesAt?: Time | null | undefined
  minimumBookingNotice?: number | undefined
  /** Whether someone who signs up waits for a host to say yes. */
  requiresConfirmation?: boolean | undefined
  confirmWithin?: number | null | undefined
  minimumRescheduleNotice?: number | undefined
  minimumCancellationNotice?: number | undefined
  disableRescheduling?: boolean | undefined
  disableCancelling?: boolean | undefined
  reminders?: readonly Reminder[] | undefined
  isPublic?: boolean | undefined
  /** Whether the people in it see each other's names. */
  showAttendees?: boolean | undefined
  /** Whether everyone who can see it sees its `location` before they book. */
  isLocationPublic?: boolean | undefined
  hideHostEmail?: boolean | undefined
}

/** An event for people to sign up for. Whoever makes it hosts it, unless `hosts` names others. */
export type CreateEventInput<Data = { data?: Record<string, unknown> }, Time = When> = EventInput<Time> &
  Data & {
    /** Repeats it by an `RRULE`, such as `FREQ=WEEKLY;BYDAY=TU,TH;COUNT=16`. Each date is an event of its own. */
    recurrence?: string | undefined
    /**
     * Days without a date, such as holidays, as `2027-12-25` in its `timeZone`. A day that it wouldn't have anyway
     * changes nothing. One that it would have still counts towards a `COUNT`.
     */
    excludedDates?: readonly string[] | undefined
    /** Whether people sign up for all of its dates at once. By the date, unless it's given. */
    bookedAsWhole?: boolean | undefined
    /** Which organization it's for. Only for the app's own server code. */
    orgId?: string | null | undefined
  }

export type UpdateEventInput<Data = { data?: Record<string, unknown> }, Time = When> = {
  eventId: string
  /** Brings back a cancelled event. */
  status?: "scheduled" | undefined
  reason?: string | undefined
} & Partial<EventInput<Time> & Data>

export type UpdateSeriesInput<Data = { data?: Record<string, unknown> }, Time = When> = {
  seriesId: string
  /** Only this date and the later ones. Every date that's ahead, unless it's given. */
  fromEventId?: string | undefined
  /** The same days with another end: a `COUNT` from the series' `startTime`, an `UNTIL`, or neither. */
  recurrence?: string | undefined
  reason?: string | undefined
} & Partial<EventInput<Time> & Data>

export type CancelSeriesInput = {
  seriesId: string
  /** Only this date and the later ones. Every date that's ahead, unless it's given. */
  fromEventId?: string | undefined
  reason?: string | undefined
}

type Invitation = {
  /** Members of the organization, or anyone with an address. */
  people: readonly (
    | { userId: string; name?: undefined; email?: undefined }
    | { userId?: undefined; name?: string | undefined; email: string }
  )[]
  /** For everyone in this call. */
  comment?: string | undefined
}

export type InviteInput = Invitation & { eventId: string }

/** Each of them is asked for every date that's ahead, with one booking. */
export type InviteToSeriesInput = Invitation & {
  seriesId: string
  /** Only this date and the later ones. */
  fromEventId?: string | undefined
}

export type ListSeriesAttendeesInput = Omit<ListAttendeesInput, "eventId" | "key" | "attended"> & { seriesId: string }

/**
 * Someone to add to a series, with what the app's form has of them. Without an account they need a name or an address.
 */
export type AddedPerson<Fields = { additionalFields?: unknown }> = (
  | { userId: string; name?: undefined; email?: undefined }
  | { userId?: undefined; name?: string | null | undefined; email?: string | null | undefined }
) & { timeZone?: string | undefined } & Partial<Fields>

export type AddSeriesAttendeesInput<Fields = { additionalFields?: Record<string, unknown> }> = {
  seriesId: string
  /** Who gets a place, in this order while there are seats. */
  people: readonly AddedPerson<Fields>[]
}

export type ListAttendeesInput = PageInput & {
  eventId: string
  /** The caller's own booking's, when they have no account. */
  key?: string | undefined
  /** Everyone who's in it or was invited, unless it's given. For hosts and managers, as is what follows. */
  status?: OneOrMore<BookingStatus> | undefined
  /** `none` finds whoever was invited and hasn't said anything. */
  answer?: OneOrMore<Answer> | "none" | undefined
  /** `none` finds whoever nobody has marked. */
  attended?: boolean | "none" | undefined
  /** Text in a name, or in an address for hosts and managers. */
  search?: string | undefined
}

export type MarkAttendanceInput = {
  eventId: string
  /** Each person's booking, and whether they came. `null` takes a mark back. */
  attendees: readonly { bookingId: string; attended: boolean | null }[]
}

type ListInput<Data extends MaybeSchema> = PageInput & {
  /** Now, unless it's given. */
  from?: When | undefined
  to?: When | undefined
  search?: string | undefined
  data?: DataFilter<Data> | undefined
  hostId?: OneOrMore<string> | undefined
  eventTypeId?: OneOrMore<string> | undefined
  /** Only what's booked from an event type, or with `false` only what a host made. */
  hasEventType?: boolean | undefined
  /** The series it's a date of. */
  seriesId?: OneOrMore<string> | undefined
  /** What it uses, such as a room. */
  resourceId?: OneOrMore<string> | undefined
  /** What the caller hosts or attends. */
  mine?: boolean | undefined
  updatedAfter?: When | undefined
  /**
   * Whose to look through. Without it, it's the organization of the series, event, event type or resource that's named,
   * and otherwise the caller's.
   */
  orgId?: string | undefined
  sort?: "startTime" | undefined
  /** `desc` for the latest first. */
  direction?: "asc" | "desc" | undefined
}

export type ListEventsInput<Data extends MaybeSchema = MaybeSchema> = ListInput<Data> & {
  /** `scheduled` unless it's given. */
  status?: OneOrMore<EventStatus> | undefined
}

export type ListSeriesInput<Data extends MaybeSchema = MaybeSchema> = ListEventsInput<Data>

export type ListBookingsInput<
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = ListInput<Data> & {
  eventId?: string | undefined
  status?: OneOrMore<BookingStatus> | undefined
  /** `none` finds the invitations that nobody has answered. */
  answer?: OneOrMore<Answer> | "none" | undefined
  additionalFields?: DataFilter<Fields> | undefined
}

/** Something only one event can use at a time. Without a schedule, it's always open. */
export type CreateResourceInput = {
  /** The hours of the location it's at. */
  scheduleId?: string | null | undefined
  /** Which organization it's in. The caller's own, unless it's given. */
  orgId?: string | null | undefined
}

/** Gives it other hours, or none. What's booked stays. */
export type UpdateResourceInput = { resourceId: string; scheduleId: string | null }
