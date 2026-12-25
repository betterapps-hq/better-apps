// What the calls take. `Time` is a `Date` or ISO text for a caller, and a `Date` for a before hook.
import type { DataFilter, MaybeSchema, OneOrMore } from "./data.js"
import type {
  Answer,
  AvailabilityMethod,
  BookingStatus,
  DateOverride,
  EventStatus,
  Reminder,
  WeeklyHours
} from "./records.js"

/** A moment, as a `Date` or ISO text. */
export type When = Date | string

export type CreateScheduleInput = {
  name: string
  timeZone: string
  hours: WeeklyHours
  /** Whether event types use it unless they name another. Someone has one default at most. */
  isDefault: boolean
  overrides?: readonly DateOverride[] | undefined
  maxPerDay?: number | null | undefined
  /** Whose hours they are. The caller's own, unless it's given. */
  userId?: string | undefined
}

export type UpdateScheduleInput = { scheduleId: string } & {
  [Key in Exclude<keyof CreateScheduleInput, "userId">]?: CreateScheduleInput[Key] | undefined
}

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
  durationMinutes?: number | undefined
  intervalMinutes?: number | null | undefined
  bufferBefore?: number | undefined
  bufferAfter?: number | undefined
  minimumBookingNotice?: number | undefined
  availableDaysInFuture?: number | undefined
  maxPerDay?: number | null | undefined
  hours?: WeeklyHours | null | undefined
  opensAt?: Time | null | undefined
  closesAt?: Time | null | undefined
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
  /** The booking that moves, so its own time doesn't block it. */
  bookingId?: string | undefined
  /** Which of its dates moves, when it has several. */
  eventId?: string | undefined
  key?: string | undefined
}

/** When people are free: one, or several who all are. For themselves and the members of their organization. */
export type PeopleTimesInput<Time = When> = {
  userIds: readonly string[]
  eventTypeId?: undefined
  hostId?: undefined
  bookingId?: undefined
  eventId?: undefined
  key?: undefined
  from: Time
  to: Time
  /** How long each slot is. Without it, each is as long as they're free. */
  durationMinutes?: number | undefined
}

export type GetAvailabilityInput<Time = When> = EventTypeTimesInput<Time> | PeopleTimesInput<Time>

/** Someone else to book for: a member of the organization, or anyone by name. */
export type PersonInput =
  | { userId: string; name?: undefined; email?: undefined }
  | { userId?: undefined; name: string; email?: string | undefined }

export type BookInput<Fields = { additionalFields?: Record<string, unknown> }, Time = When> = {
  eventTypeId: string
  startTime: Time
  hostId?: string | undefined
  /** What a signed-in person's provider has, unless it's typed. Someone without an account has to type both. */
  name?: string | undefined
  email?: string | undefined
  timeZone?: string | undefined
  /** Books for someone else. For hosts, managers and server code. */
  person?: PersonInput | undefined
  /** Books over whatever is in the way. For hosts, managers and server code. */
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

export type RescheduleBookingInput<Time = When> = BookingRef & {
  /** The date that moves, also when there's only one. */
  eventId: string
  startTime: Time
  reason?: string | undefined
  allowConflicts?: boolean | undefined
}

export type RequestRescheduleInput<Time = When> = {
  bookingId: string
  eventId: string
  /** `maybe` keeps the old time meanwhile, `no` frees it, and `yes` takes back a `maybe`. */
  answer: Answer
  comment?: string | undefined
  proposedTime?: { startTime: Time; endTime?: Time | undefined } | undefined
}

export type CancelBookingInput = BookingRef & { reason?: string | undefined }

export type AnswerBookingEventInput = BookingRef & {
  eventId: string
  /** Keeps the time when a host has asked for another. */
  answer: "yes"
  comment?: string | undefined
  timeZone?: string | undefined
}

export type AnswerRequestInput = {
  bookingId: string
  /** The one on the booking when it was shown, so nobody says yes to a time they haven't seen. */
  requestId: string
  status: "confirmed" | "declined"
  /** Why it was declined. */
  reason?: string | undefined
}

export type UpdateEventInput<Data = { data?: Record<string, unknown> }, Time = When> = {
  eventId: string
  /** Brings back a cancelled event. */
  status?: "scheduled" | undefined
  /** Everyone who hosts it from now on. */
  hosts?: readonly { userId: string }[] | undefined
  /** A moment, or local time such as `2027-01-12T18:00`, which is read in the event's `timeZone`. */
  startTime?: Time | undefined
  durationMinutes?: number | undefined
  timeZone?: string | undefined
  title?: string | undefined
  description?: string | null | undefined
  location?: string | null | undefined
  /** For the next time whoever booked moves it. What they booked already stays as it is. */
  requiresConfirmation?: boolean | undefined
  confirmWithin?: number | null | undefined
  minimumRescheduleNotice?: number | undefined
  minimumCancellationNotice?: number | undefined
  disableRescheduling?: boolean | undefined
  disableCancelling?: boolean | undefined
  reminders?: readonly Reminder[] | undefined
  hideHostEmail?: boolean | undefined
  reason?: string | undefined
} & Partial<Data>

type ListInput<Data extends MaybeSchema> = PageInput & {
  /** Now, unless it's given. */
  from?: When | undefined
  to?: When | undefined
  search?: string | undefined
  data?: DataFilter<Data> | undefined
  hostId?: OneOrMore<string> | undefined
  eventTypeId?: OneOrMore<string> | undefined
  /** What the caller hosts or attends. */
  mine?: boolean | undefined
  updatedAfter?: When | undefined
  orgId?: string | undefined
  sort?: "startTime" | undefined
  /** `desc` for the latest first. */
  direction?: "asc" | "desc" | undefined
}

export type ListEventsInput<Data extends MaybeSchema = MaybeSchema> = ListInput<Data> & {
  /** `scheduled` unless it's given. */
  status?: OneOrMore<EventStatus> | undefined
}

export type ListBookingsInput<
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = ListInput<Data> & {
  eventId?: string | undefined
  status?: OneOrMore<BookingStatus> | undefined
  additionalFields?: DataFilter<Fields> | undefined
}
