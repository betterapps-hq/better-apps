# Scheduling options

Everything an app can pass to `scheduling({ … })`. All of it is optional: without any, people can book each other, and
only see what [the rules](spec.md#the-apps-rules) allow by default.

**This page has the whole design, which is built [a part at a time](spec.md#build-order).** Until its part is there, an
option isn't in the package's type, so TypeScript refuses it: a hook of
[a call that's still to come](api.md#calls-still-to-come), and any setting, limit or filter for classes booked as a
whole, waitlists or resources.

## An example

A studio with its own data, rules, defaults and limits:

```ts
export const appScheduling = scheduling({
  data: { event: z.object({ level: z.string() }) },
  additionalFields: z.object({ phone: z.string().optional() }),
  canManage: ({ actor }) => actor.roles.includes("manager"),
  canViewBooking: ({ actor }) => actor.roles.includes("manager"),
  canManageSchedules: ({ actor, userId }) => actor.userId === userId || actor.roles.includes("manager"),
  getBusyTimes: ({ userIds, from, to }) => calendars.busyTimes(userIds, { from, to }),
  defaults: {
    eventType: { availableDaysInFuture: 90, bufferAfter: 10 },
    event: { capacity: 20, waitlist: { mustConfirm: true } }
  },
  limits: { peoplePerEvent: 5000, hostsPerEventType: 20 },
  hooks: {
    before: {
      book: ({ input, request }) => limitVisitor(request).then(() => input)
    }
  }
})
```

## The type

```ts
import type { Actor, Share, StandardSchemaV1 } from "better-apps"

/** How scheduling is set up in an app. */
export type SchedulingOptions = {
  /** What the app keeps with each of these, checked by its own schemas. A series uses the `event` one. */
  data?: { eventType?: DataSchema; event?: DataSchema }
  /** The questions someone answers when they book. */
  additionalFields?: DataSchema

  /** Who makes and changes event types, series and events. A signed-in person who's their only host, by default. */
  canManage?: Check<{ actor: Actor; orgId: string | null; hosts: readonly string[] } & SchedulingSubject>
  /** What someone sees of the private event types and the events hosts make. All of it for members, by default. */
  canView?: Sees<{ actor: Actor | null; orgId: string | null; type: "eventType" | "event" | "series" }, EventFilter>
  /** Which bookings someone sees, besides their own and those they host. No others, by default. */
  canViewBooking?: Sees<{ actor: Actor; orgId: string | null }, BookingFilter>
  /** Who can book it. Anyone who sees it by the app's rules, by default. */
  canBook?: Check<{ actor: Actor | null } & SchedulingSubject>
  /** Whether a shared link lets someone book. It doesn't, by default. */
  canBookWhenShared?: Check<{ actor: Actor | null; share: Share } & SchedulingSubject>
  /** Who sees someone's hours. That person, and whoever can change them, by default. A location's have no `userId`. */
  canViewSchedules?: Check<{ actor: Actor; userId: string | null; scheduleId: string | null }>
  /** Who sets someone's hours. That person, by default, and nobody a location's. New ones have no `scheduleId` yet. */
  canManageSchedules?: Check<{ actor: Actor; userId: string | null; scheduleId: string | null }>

  /** When people are busy outside the app. Someone who isn't in the list is free. Nobody is busy, by default. */
  getBusyTimes?: (args: {
    userIds: readonly string[]
    from: Date
    to: Date
  }) => readonly BusyTime[] | Promise<readonly BusyTime[]>

  /** What a setting is when whoever makes something leaves it out. */
  defaults?: { eventType?: EventTypeDefaults; event?: EventDefaults }
  /** The most of everything. */
  limits?: Partial<SchedulingLimits>
  /** Checks and changes before a call, or refuses it by throwing. */
  hooks?: { before?: BeforeHooks }
}
```

- **The records**, such as `Booking` and `EventType`, are those in [what comes back](api.md#what-comes-back), with the
  app's own `data` and `additionalFields` typed from its schemas. So are those in a filter.
- Every optional field also takes `undefined`, which is left out here.

### What the rules get

```ts
type DataSchema = StandardSchemaV1<unknown, Record<string, unknown>>
type Check<Args> = (args: Args) => boolean | Promise<boolean>

/** Everything, nothing, or what matches the filter, or one of several. The database applies it. */
type Sees<Args, Filter> = (args: Args) => Seen<Filter> | Promise<Seen<Filter>>
type Seen<Filter> = boolean | Filter | readonly Filter[]

/** What's there has to match, and a list matches any of its values. An empty one matches nothing. */
export type EventFilter = {
  hostId?: OneOrMore<string>
  eventTypeId?: OneOrMore<string>
  seriesId?: OneOrMore<string>
  resourceId?: OneOrMore<string>
  data?: Record<string, OneOrMore<string | number | boolean>>
}
export type BookingFilter = EventFilter & {
  additionalFields?: Record<string, OneOrMore<string | number | boolean>>
}
type OneOrMore<Value> = Value | readonly Value[]

/** What a rule is asked about: exactly one of these. One that's being made has no `id` yet. */
export type SchedulingSubject =
  | { eventType: EventType; event?: undefined; series?: undefined }
  | { eventType?: undefined; event: ScheduledEvent; series?: undefined }
  | { eventType?: undefined; event?: undefined; series: EventSeries }

/** A time someone is busy, as a `Date` or ISO text. */
export type BusyTime = { userId: string; startTime: Date | string; endTime: Date | string }
```

### Defaults

[Settings](spec.md#settings) says what each one does. The comment is what it is when the app sets no default.

```ts
/** For event types and for the events hosts make. Lengths are in minutes. */
type SharedDefaults = {
  location?: string | null // none
  durationMinutes?: number // 30
  capacity?: number | null // none for an event type, and `peoplePerEvent` for an event
  requiresConfirmation?: boolean // false
  confirmWithin?: number | null // none, so a request waits until the start
  minimumBookingNotice?: number // 60 for an event type, and 0 for an event
  minimumRescheduleNotice?: number // 0
  minimumCancellationNotice?: number // 0
  disableRescheduling?: boolean // false
  disableCancelling?: boolean // false
  reminders?: readonly Reminder[] // none
  isPublic?: boolean // false
  showAttendees?: boolean // false
  hideHostEmail?: boolean // false
}

export type EventTypeDefaults = SharedDefaults & {
  availabilityMethod?: "collective" | "maxAvailability" | "maxFairness" // "maxAvailability"
  hours?: WeeklyHours | null // all of the host's
  intervalMinutes?: number | null // the `durationMinutes`
  bufferBefore?: number // 0
  bufferAfter?: number // 0
  availableDaysInFuture?: number // 60
  maxPerDay?: number | null // no limit, for each host
  maxOccurrences?: number // 1
}

export type EventDefaults = SharedDefaults & {
  waitlist?: {
    size?: number // `peoplePerWaitlist`
    mustConfirm?: boolean // false
    confirmWithin?: number // 10
    closeBefore?: number // 60
  } | null // none
}

/** Counted from the start, or from the end. */
export type Reminder = { recipient: "hosts" | "attendees" } & (
  | { minutesBeforeEvent: number; minutesAfterEvent?: undefined }
  | { minutesAfterEvent: number; minutesBeforeEvent?: undefined }
)

/** Ranges of local time for each day, such as `{ MO: [["09:00", "12:00"], ["13:00", "17:00"]] }`. */
export type WeeklyHours = Partial<
  Record<"MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU", readonly (readonly [string, string])[]>
>
```

- **What someone sets wins over a default**, and `null` says "none" where the app has one, such as `maxPerDay: null`.
- **A default is filled in when something is made.** Changing one leaves what's there as it was.
- The other settings have no default: `title`, `description`, `hosts`, `resourceIds`, `scheduleId`, `data`, `opensAt`,
  `closesAt`, `recurrence`, `bookedAsWhole`, `isPaused` and `isArchived`.

### Before hooks

One for each call that changes something, and one for `getAvailability`: 26 in all.

```ts
/** Returns the input, changed or not, or throws to refuse. */
type Hook<Input, About = unknown> = (
  args: { input: Input; actor: Actor | null; request: Request | null } & About
) => Input | Promise<Input>

type AboutEvent = { event: ScheduledEvent }
type AboutSeries = { series: EventSeries }
type AboutBooking = { booking: Booking; events: readonly BookingEvent[] }
type AboutSchedule = { schedule: Schedule }

export type BeforeHooks = {
  createSchedule?: Hook<CreateScheduleInput>
  updateSchedule?: Hook<UpdateScheduleInput, AboutSchedule>
  deleteSchedule?: Hook<{ scheduleId: string }, AboutSchedule>

  createEventType?: Hook<CreateEventTypeInput>
  updateEventType?: Hook<UpdateEventTypeInput, { eventType: EventType }>
  /** `eventTypes` is empty when it's about people or resources. */
  getAvailability?: Hook<GetAvailabilityInput, { eventTypes: readonly EventType[] }>

  createEvent?: Hook<CreateEventInput>
  updateEvent?: Hook<UpdateEventInput, AboutEvent>
  cancelEvent?: Hook<{ eventId: string; reason?: string }, AboutEvent>
  invite?: Hook<InviteInput, AboutEvent>
  markAttendance?: Hook<MarkAttendanceInput, AboutEvent>

  updateSeries?: Hook<UpdateSeriesInput, AboutSeries>
  cancelSeries?: Hook<{ seriesId: string; fromEventId?: string; reason?: string }, AboutSeries>
  inviteToSeries?: Hook<InviteToSeriesInput, AboutSeries>
  addSeriesAttendees?: Hook<AddSeriesAttendeesInput, AboutSeries>

  book?: Hook<BookInput, SchedulingSubject>
  updateBooking?: Hook<UpdateBookingInput, AboutBooking>
  rescheduleBooking?: Hook<RescheduleBookingInput, AboutBooking>
  requestReschedule?: Hook<RequestRescheduleInput, AboutBooking>
  cancelBooking?: Hook<{ bookingId: string; fromEventId?: string; reason?: string }, AboutBooking>
  cancelBookingEvent?: Hook<{ bookingId: string; eventId: string; reason?: string }, AboutBooking>
  answerRequest?: Hook<AnswerRequestInput, AboutBooking>
  answerInvitation?: Hook<AnswerInvitationInput, AboutBooking>
  answerBookingEvent?: Hook<AnswerBookingEventInput, AboutBooking>
  promoteBooking?: Hook<{ bookingId: string }, AboutBooking>
  promoteBookingEvent?: Hook<{ bookingId: string; eventId: string }, AboutBooking>
}
```

[The API page](api.md#the-calls) has what each input takes. `actor` is `null` for someone who isn't signed in, and for
the app's own server code, which has no `request` either.

## Limits

Each can be changed with `limits`:

```ts
/** The most of everything. The comment is what it is when the app doesn't say. */
export type SchedulingLimits = {
  hostsPerEventType: number // 50
  hostsPerEvent: number // 10, the hosts who attend one event
  resourcesPerEvent: number // 10, the resources of one event, or in `resourceIds`
  eventTypesPerSearch: number // 10, the event types in one `getAvailability` call
  daysPerSearch: number // 62, the days in one `getAvailability` call
  peoplePerSearch: number // 20, the people in `attendeeIds`, or in `userIds`
  datesPerSeries: number // 365, the dates in a series that ends
  daysPlannedAhead: number // 365, how far ahead a series with no end has its dates on the calendar
  peoplePerEvent: number // 1000
  peoplePerWaitlist: number // 1000
  peoplePerCall: number // 100, the people marked, invited or added, or whose keys are read, in one call
  rowsPerChange: number // 1000, people times dates in one change to a series
  remindersPerEvent: number // 5
  overridesPerSchedule: number // 100, the date overrides in a schedule. Two weeks off is one
  rangesPerDay: number // 4, the ranges of hours in one day
  commentLength: number // 1000, the characters in a `comment`
  additionalFieldsSize: number // 16384, the bytes in a booking's `additionalFields`
}
```

- **Going over one is `INVALID_INPUT`**, and the message says what the most is. A full event is `FULL`.
- **Lowering one is always safe.** It's for what's made or changed from then on, and leaves what's there as it was.
- **Raising one makes the slowest calls slower.** Working out two months of slots for 50 hosts already takes more
  computing than the free plan of Cloudflare Workers allows. The paid plan has plenty.
- **`rowsPerChange` is what a change to a series does at a time**, which takes 0.1 to 0.2 seconds on SQLite. One event
  needs no such limit, since [everyone in it moves at once](spec.md#big-changes).
- **Inviting 100 people sends 100 messages**, and each takes two queries to send. They go out after the answer. On D1's
  free plan, which allows 50 queries a request, the rest wait for the next `app.deliverEvents()`. An app with bigger
  classes runs it every minute, or uses D1's paid plan.

Five numbers are fixed. Finding busy times quickly depends on the first two, and no app gains from changing the others:

| Number | What                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------- |
| 14     | The days one event can last. Something longer is a series with a date for each day                      |
| 1      | The days a break before or after an event can last                                                      |
| 10     | The dates a booking shows in a list. `getBooking` has them all                                          |
| 10     | Seconds that joining a busy class [keeps trying](tables.md#never-booked-twice) before it's a `CONFLICT` |
| 100    | The values one database statement takes on D1. Longer lists are read in parts, which nobody has to know |
