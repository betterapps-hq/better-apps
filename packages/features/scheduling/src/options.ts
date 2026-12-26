import type { Actor, Share } from "better-apps"
import type {
  AddSeriesAttendeesInput,
  AnswerBookingEventInput,
  AnswerInvitationInput,
  AnswerRequestInput,
  BookInput,
  CancelBookingInput,
  CancelSeriesInput,
  CreateEventInput,
  CreateEventTypeInput,
  CreateScheduleInput,
  GetAvailabilityInput,
  InviteInput,
  InviteToSeriesInput,
  MarkAttendanceInput,
  PromoteBookingEventInput,
  PromoteBookingInput,
  RequestRescheduleInput,
  RescheduleBookingInput,
  UpdateBookingInput,
  UpdateEventInput,
  UpdateEventTypeInput,
  UpdateScheduleInput,
  UpdateSeriesInput,
  WaitlistInput
} from "./callInputs.js"
import type { CheckedData, DataFilter, DataOf, DataSchema, MaybeSchema, OneOrMore } from "./data.js"
import type { SchedulingLimits } from "./limits.js"
import type {
  AvailabilityMethod,
  Booking,
  BookingEvent,
  EventSeries,
  EventType,
  Reminder,
  Schedule,
  ScheduledEvent,
  WeeklyHours
} from "./records.js"

type Check<Args> = (args: Args) => boolean | Promise<boolean>

/** Everything, nothing, or what matches the filter, or one of several. The database applies it. */
export type Seen<Filter> = boolean | Filter | readonly Filter[]
type Sees<Args, Filter> = (args: Args) => Seen<Filter> | Promise<Seen<Filter>>

/** What's there has to match, and a list matches any of its values. An empty one matches nothing. */
export type EventFilter<Data extends MaybeSchema = MaybeSchema> = {
  hostId?: OneOrMore<string>
  eventTypeId?: OneOrMore<string>
  /** Only what's booked from an event type, or with `false` only what a host made. Event types can't be found by it. */
  hasEventType?: boolean
  /** The series it's a date of. Event types have none. */
  seriesId?: OneOrMore<string>
  /** What it uses, such as a room. */
  resourceId?: OneOrMore<string>
  metadata?: DataFilter<Data>
}

export type BookingFilter<
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = EventFilter<Data> & { additionalFields?: DataFilter<Fields> }

/** One that's being made has no `id` yet. */
type OrNew<Record extends { id: string }> = Omit<Record, "id"> & { id: string | null }

/** What a rule is asked about: exactly one of these. */
export type SchedulingSubject<
  TypeData extends MaybeSchema = MaybeSchema,
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> =
  | { eventType: OrNew<EventType<DataOf<TypeData>>>; event?: undefined; series?: undefined }
  | { eventType?: undefined; event: OrNew<ScheduledEvent<DataOf<Data>, DataOf<Fields>>>; series?: undefined }
  | { eventType?: undefined; event?: undefined; series: OrNew<EventSeries<DataOf<Data>>> }

/** A time someone is busy, as a `Date` or ISO text. */
export type BusyTime = { userId: string; startTime: Date | string; endTime: Date | string }

/** What a setting is when whoever makes something leaves it out. Lengths are in minutes. */
export type SharedDefaults = {
  location?: string | null | undefined
  /** `30` without one. */
  durationMinutes?: number | undefined
  /** None for an event type, and `peoplePerEvent` for an event, without one. */
  capacity?: number | null | undefined
  /** `60` for an event type and `0` for an event, without one. */
  minimumBookingNotice?: number | undefined
  /** Whether a booking waits for a host to say yes. It doesn't, without one. */
  requiresConfirmation?: boolean | undefined
  /** The minutes a host has to answer. A request waits until the start, without one. */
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

/** The same for an event that a host makes, which can have a waitlist. */
export type EventDefaults = SharedDefaults & {
  /** None, without one. Also what's left out when an event sets only some of it. */
  waitlist?: WaitlistInput | null | undefined
}

/** The same for an event type, which has a few more. */
export type EventTypeDefaults = SharedDefaults & {
  /** `"maxAvailability"` without one. */
  availabilityMethod?: AvailabilityMethod | undefined
  /** The gap between start times. The `durationMinutes`, without one. */
  intervalMinutes?: number | null | undefined
  bufferBefore?: number | undefined
  bufferAfter?: number | undefined
  /** `60` without one. */
  availableDaysInFuture?: number | undefined
  /** How many of these a host takes in a day. No limit, without one. */
  maxPerDay?: number | null | undefined
  /** The hours it can be booked, inside each host's own. */
  hours?: WeeklyHours | null | undefined
  /** How many dates someone can book at once, when it has a `recurrence`. `1` without one. */
  maxOccurrences?: number | undefined
}

type AboutSeries<Data extends MaybeSchema> = { series: EventSeries<DataOf<Data>> }

/** Returns the input, changed or not, or throws to refuse. */
type Hook<Input, About = unknown> = (
  args: { input: Input; actor: Actor | null; request: Request | null } & About
) => Input | Promise<Input>

/**
 * Checks and changes before a call, or refuses it by throwing. What a hook returns is checked again, apart from `metadata`
 * and `additionalFields`: it gets those as the app's schemas returned them, and they're saved as it leaves them.
 */
export type BeforeHooks<
  TypeData extends MaybeSchema = MaybeSchema,
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = {
  createSchedule?: Hook<CreateScheduleInput> | undefined
  updateSchedule?: Hook<UpdateScheduleInput, { schedule: Schedule }> | undefined
  deleteSchedule?: Hook<{ scheduleId: string }, { schedule: Schedule }> | undefined
  createEventType?: Hook<CreateEventTypeInput<CheckedData<TypeData, "metadata">, Date>> | undefined
  updateEventType?:
    | Hook<UpdateEventTypeInput<CheckedData<TypeData, "metadata">, Date>, { eventType: EventType<DataOf<TypeData>> }>
    | undefined
  getAvailability?: Hook<GetAvailabilityInput<Date>, { eventTypes: readonly EventType<DataOf<TypeData>>[] }> | undefined
  createEvent?: Hook<CreateEventInput<CheckedData<Data, "metadata">, Date | string>> | undefined
  updateEvent?: Hook<UpdateEventInput<CheckedData<Data, "metadata">, Date>, AboutEvent<Data, Fields>> | undefined
  cancelEvent?: Hook<{ eventId: string; reason?: string | undefined }, AboutEvent<Data, Fields>> | undefined
  invite?: Hook<InviteInput, AboutEvent<Data, Fields>> | undefined
  updateSeries?: Hook<UpdateSeriesInput<CheckedData<Data, "metadata">, Date | string>, AboutSeries<Data>> | undefined
  cancelSeries?: Hook<CancelSeriesInput, AboutSeries<Data>> | undefined
  inviteToSeries?: Hook<InviteToSeriesInput, AboutSeries<Data>> | undefined
  addSeriesAttendees?:
    | Hook<AddSeriesAttendeesInput<CheckedData<Fields, "additionalFields">>, AboutSeries<Data>>
    | undefined
  markAttendance?: Hook<MarkAttendanceInput, AboutEvent<Data, Fields>> | undefined
  book?:
    | Hook<BookInput<CheckedData<Fields, "additionalFields">, Date>, SchedulingSubject<TypeData, Data, Fields>>
    | undefined
  updateBooking?:
    | Hook<UpdateBookingInput<CheckedData<Fields, "additionalFields">>, AboutBooking<Data, Fields>>
    | undefined
  rescheduleBooking?: Hook<RescheduleBookingInput<Date>, AboutBooking<Data, Fields>> | undefined
  requestReschedule?: Hook<RequestRescheduleInput<Date>, AboutBooking<Data, Fields>> | undefined
  cancelBooking?: Hook<CancelBookingInput, AboutBooking<Data, Fields>> | undefined
  cancelBookingEvent?: Hook<CancelBookingInput & { eventId: string }, AboutBooking<Data, Fields>> | undefined
  answerBookingEvent?: Hook<AnswerBookingEventInput<Date>, AboutBooking<Data, Fields>> | undefined
  answerInvitation?: Hook<AnswerInvitationInput<Date>, AboutBooking<Data, Fields>> | undefined
  answerRequest?: Hook<AnswerRequestInput, AboutBooking<Data, Fields>> | undefined
  promoteBooking?: Hook<PromoteBookingInput, AboutBooking<Data, Fields>> | undefined
  promoteBookingEvent?: Hook<PromoteBookingEventInput, AboutBooking<Data, Fields>> | undefined
}

type AboutEvent<Data extends MaybeSchema, Fields extends MaybeSchema> = {
  event: ScheduledEvent<DataOf<Data>, DataOf<Fields>>
}

type AboutBooking<Data extends MaybeSchema, Fields extends MaybeSchema> = {
  booking: Booking<DataOf<Fields>>
  events: readonly BookingEvent<DataOf<Data>>[]
}

/** How scheduling is set up in an app. All of it is optional. */
export type SchedulingOptions<
  TypeData extends MaybeSchema = MaybeSchema,
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = {
  /** What the app keeps with each of these, checked by its own schemas. A series uses the `event` one. */
  metadata?: { eventType?: (TypeData & DataSchema) | undefined; event?: (Data & DataSchema) | undefined } | undefined
  /** The questions someone answers when they book. */
  additionalFields?: (Fields & DataSchema) | undefined
  /** Who makes and changes event types, series and events. A signed-in person who's their only host, by default. */
  canManage?:
    | Check<
        { actor: Actor; orgId: string | null; hosts: readonly string[] } & SchedulingSubject<TypeData, Data, Fields>
      >
    | undefined
  /**
   * What someone sees of the private event types, or of the private events and series that hosts made. All of it for
   * the organization's members, by default.
   */
  canView?:
    | Sees<{ actor: Actor | null; orgId: string | null; type: "eventType" | "event" | "series" }, EventFilter>
    | undefined
  /** Which bookings someone sees, besides their own and those they host. No others, by default. */
  canViewBooking?: Sees<{ actor: Actor; orgId: string | null }, BookingFilter<Data, Fields>> | undefined
  /** Who can book it. Anyone who sees it by the app's rules, by default. */
  canBook?: Check<{ actor: Actor | null } & SchedulingSubject<TypeData, Data, Fields>> | undefined
  /** Whether a shared link lets someone book. It doesn't, by default. */
  canBookWhenShared?:
    | Check<{ actor: Actor | null; share: Share } & SchedulingSubject<TypeData, Data, Fields>>
    | undefined
  /**
   * Who sees someone's hours, or with a `userId` of `null` a location's. That person, and whoever can change them, by
   * default.
   */
  canViewSchedules?: Check<{ actor: Actor; userId: string | null; scheduleId: string | null }> | undefined
  /** Who sets someone's hours. That person, by default, and nobody a location's. New ones have no `scheduleId` yet. */
  canManageSchedules?: Check<{ actor: Actor; userId: string | null; scheduleId: string | null }> | undefined
  /** When people are busy outside the app. Someone who isn't in the list is free. Nobody is busy, by default. */
  getBusyTimes?:
    | ((args: {
        userIds: readonly string[]
        from: Date
        to: Date
      }) => readonly BusyTime[] | Promise<readonly BusyTime[]>)
    | undefined
  /** What a setting is when whoever makes something leaves it out. */
  defaults?: { eventType?: EventTypeDefaults | undefined; event?: EventDefaults | undefined } | undefined
  /** The most of everything. */
  limits?: Partial<SchedulingLimits> | undefined
  hooks?: { before?: BeforeHooks<TypeData, Data, Fields> | undefined } | undefined
}
