// What the calls return, and what the app's rules and messages get. Dates are `Date`s on the server and ISO text in a
// browser.

/** Ranges of local time for each day, such as `{ MO: [["09:00", "12:00"], ["13:00", "17:00"]] }`. */
export type WeeklyHours = {
  [Day in "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU"]?: readonly (readonly [from: string, to: string])[] | undefined
}

/** Other hours on one date, or on every date from one to another. Without any, it's a day off. */
export type DateOverride = {
  hours: readonly (readonly [from: string, to: string])[]
  note?: string | null | undefined
} & (
  | { date: string; from?: undefined; to?: undefined }
  | { date?: undefined; /** Both days are part of it. */ from: string; to: string }
)

/** The hours a person can be booked, or when a location is open. */
export type Schedule = {
  id: string
  /** Whose they are, or `null` for a location's. */
  userId: string | null
  /** A location's organization. `null` for a person's, which count in every organization they're in. */
  orgId: string | null
  name: string
  timeZone: string
  hours: WeeklyHours
  overrides: readonly DateOverride[]
  /** The most they host in a day, of everything. It only counts on their default schedule. */
  maxPerDay: number | null
  isDefault: boolean
  createdAt: Date
}

/** Something that only one event can use at a time, such as a room. What it is, only the app knows. */
export type Resource = {
  id: string
  orgId: string | null
  /** The schedule that says when it's open, or `null` when that's always. */
  scheduleId: string | null
}

/** Counted from the start, or from the end. */
export type Reminder = { recipient: "hosts" | "attendees" } & (
  | { minutesBeforeEvent: number; minutesAfterEvent?: undefined }
  | { minutesAfterEvent: number; minutesBeforeEvent?: undefined }
)

/** Who hosts. What isn't known, or isn't for whoever asks, is `null`. */
export type Host = {
  userId: string
  name: string | null
  image: string | null
  email: string | null
  timeZone: string | null
}

/** Someone who can host an event type. The rest is `null` for anyone but its hosts and managers. */
export type EventTypeHost = Host & {
  /** The schedule it's booked by, or `null` for their default one. */
  scheduleId: string | null
  /** Whether they attend every time. */
  isFixed: boolean | null
  /** One host from each group attends. */
  group: string | null
}

/**
 * How the hosts of an event type share its bookings: all of them attend, or one does, picked by who was booked longest
 * ago. With `maxFairness`, only the half who were booked longest ago show their times.
 */
export type AvailabilityMethod = "collective" | "maxAvailability" | "maxFairness"

/** Settings that an event type and an event have. An event that's booked keeps its own copy. */
export type SharedSettings = {
  /** The most people one event takes. Without it, each time is for one booking. */
  capacity: number | null
  /** Whether a booking waits for a host to say yes. */
  requiresConfirmation: boolean
  /** The minutes a host has to answer. Without it, a request waits until the start. */
  confirmWithin: number | null
  minimumRescheduleNotice: number
  minimumCancellationNotice: number
  disableRescheduling: boolean
  disableCancelling: boolean
  reminders: readonly Reminder[]
  hideHostEmail: boolean
  /** Whether the people in it see each other's names. */
  showAttendees: boolean
  /** Whether everyone who can see it sees its `location`, and not only who has a place. */
  isLocationPublic: boolean
  minimumBookingNotice: number
  opensAt: Date | null
  closesAt: Date | null
  isPublic: boolean
}

/** How people wait for a place in something that's full. Lengths are in minutes. */
export type Waitlist = {
  /** How many people can wait. */
  size: number
  /** Whether someone has to confirm a place before it's theirs. Without it, they get it at once. */
  mustConfirm: boolean
  /** How long they have to confirm it. */
  confirmWithin: number
  /** How long before the start it closes. */
  closeBefore: number
}

/** Something people can book again and again, such as "Intro call". */
export type EventType<Data = unknown> = SharedSettings & {
  id: string
  orgId: string | null
  title: string
  description: string | null
  /** `null` for anyone but its hosts and managers, unless it `isLocationPublic`. */
  location: string | null
  hosts: EventTypeHost[]
  availabilityMethod: AvailabilityMethod
  /** The hours of the location it's at. `null` without one, and for anyone but its hosts and managers. */
  scheduleId: string | null
  /** What each event that's booked from it uses, such as a room. */
  resourceIds: string[]
  durationMinutes: number
  intervalMinutes: number | null
  bufferBefore: number
  bufferAfter: number
  availableDaysInFuture: number
  maxPerDay: number | null
  hours: WeeklyHours | null
  /** How someone's own appointments repeat, such as `FREQ=WEEKLY`. */
  recurrence: string | null
  /** How many dates someone can book at once, when it has a `recurrence`. */
  maxOccurrences: number
  isPaused: boolean
  isArchived: boolean
  data: Data
  createdAt: Date
  updatedAt: Date
}

/** Who or what ended something. What isn't known, or isn't for whoever asks, is `null`. */
export type EndedBy = {
  /**
   * `attendee` is whoever booked, `user` anyone else who's signed in, `app` its own server code, and `system` a rule.
   */
  type: "attendee" | "user" | "app" | "system"
  userId: string | null
  name: string | null
  rule: EndingRule | null
}

/** The rules that end something nobody cancelled. */
export type EndingRule = "noAnswer" | "notConfirmed" | "waitlistClosed" | "removed"

export type EventStatus = "scheduled" | "cancelled"
/**
 * Where a booking stands on a date. It's `pending` until a host says yes, and `declined` when they don't. Someone a
 * host asked to come is `invited` until they say yes. On the waitlist it's `waitlisted`, and `offered` while a place is
 * held until they confirm it.
 */
export type BookingStatus = "confirmed" | "offered" | "pending" | "waitlisted" | "invited" | "declined" | "cancelled"

/** What someone answered. */
export type Answer = "yes" | "no" | "maybe"

export type ProposedTime = { startTime: Date; endTime: Date }

/** What someone booked. */
export type Booking<AdditionalFields = unknown> = {
  id: string
  orgId: string | null
  /**
   * The first of `confirmed`, `offered`, `pending`, `waitlisted`, `invited`, `declined` and `cancelled` that any of its
   * dates has. For a series booked as a whole, it's what they have in the series.
   */
  status: BookingStatus
  /** What an answer names, while a host still has to confirm it. */
  requestId: string | null
  /** For a series booked as a whole: their place on its waitlist, from 1. Otherwise each date has its own. */
  waitlistPosition: number | null
  /**
   * For a series booked as a whole: until when a host can confirm it, or they can confirm a place from the waitlist.
   * Otherwise each date has its own.
   */
  answerBy: Date | null
  /** For a series booked as a whole: why it ended. Otherwise each date has its own. */
  reason: string | null
  /** For a series booked as a whole: who ended it. Otherwise each date has its own. */
  endedBy: EndedBy | null
  userId: string | null
  name: string | null
  email: string | null
  timeZone: string | null
  /** Whether a host asked them to come, and they didn't book it themselves. */
  isInvited: boolean
  /** What a host wrote with the invitation. */
  invitationComment: string | null
  /** `null` for someone who was invited, who filled in nothing. */
  additionalFields: AdditionalFields | null
  createdAt: Date
  updatedAt: Date
}

type EventRecord<Data> = SharedSettings & {
  /** `null` when nobody can wait for a place. */
  waitlist: Waitlist | null
  id: string
  orgId: string | null
  eventTypeId: string | null
  /** The series it's a date of. `null` for something that doesn't repeat. */
  seriesId: string | null
  /** The start that the rule of its series gave it. It stays when only this date moves. */
  originalStartTime: Date | null
  /** Whether people sign up for the whole series, and not for a date. */
  bookedAsWhole: boolean
  title: string
  description: string | null
  /** `null` for someone who only looks, or who gave up their place, unless it `isLocationPublic`. */
  location: string | null
  startTime: Date
  endTime: Date
  timeZone: string
  hosts: Host[]
  /** What it uses, such as a room. */
  resourceIds: string[]
  /** How many people have a place. */
  coming: number
  /** How many more people can get in. `0` for a time that one person booked, and while someone is waiting. */
  seatsLeft: number
  /** How many people are waiting for a place. */
  waitlisted: number
  /** Goes up with every change, for a calendar file. */
  sequence: number
  data: Data | null
  createdAt: Date
  updatedAt: Date
}

/** One thing at one time, with its hosts and attendees. */
export type ScheduledEvent<Data = unknown, AdditionalFields = unknown> = EventRecord<Data> & {
  status: EventStatus
  /** What someone typed when it was last changed, moved or cancelled. */
  reason: string | null
  endedBy: EndedBy | null
  /** The booking that made it, for someone who can see it. `null` with a `capacity`, and when a host made it. */
  booking: Booking<AdditionalFields> | null
}

/** Something that repeats, such as a class on Tuesdays. Each of its dates is an event of its own. */
export type EventSeries<Data = unknown> = SharedSettings & {
  /** For the series when it's booked as a whole, and otherwise for each date. `null` when nobody can wait. */
  waitlist: Waitlist | null
  id: string
  orgId: string | null
  /** The event type of appointments that repeat. `null` for what a host made. */
  eventTypeId: string | null
  /** `cancelled` once every one of its dates is. */
  status: EventStatus
  title: string
  description: string | null
  /** `null` for someone who only looks, unless it `isLocationPublic`. */
  location: string | null
  /** The `RRULE` that says on which days. */
  recurrence: string
  /** The days it leaves out, such as `2027-12-25`. */
  excludedDates: string[]
  /** The start of the rule's first date. */
  startTime: Date
  timeZone: string
  durationMinutes: number
  /** Who hosts the dates that are added to it. Each date has its own hosts too. */
  hosts: Host[]
  /** What those dates use, such as a room. Each date has its own too. */
  resourceIds: string[]
  /** Whether people sign up for all of it, and not for a date. */
  bookedAsWhole: boolean
  /** How many more people can get in. `null` when people book it by the date, since each has its own seats. */
  seatsLeft: number | null
  /** How many people are waiting for a place. `null` when people book it by the date. */
  waitlisted: number | null
  /** The start of its first and last date that's on. One with no end has its dates a year ahead. */
  firstStartTime: Date
  lastStartTime: Date
  data: Data | null
  createdAt: Date
  updatedAt: Date
}

/** One of a booking's events. Its `status`, `reason` and `endedBy` are the booking's. */
export type BookingEvent<Data = unknown> = EventRecord<Data> & {
  status: BookingStatus
  /** Their place on the waitlist, from 1. `null` when they aren't waiting. */
  waitlistPosition: number | null
  /** Until when a host can confirm it, or they can confirm a place from the waitlist. `null` when nobody has to. */
  answerBy: Date | null
  reason: string | null
  endedBy: EndedBy | null
  answer: Answer | null
  /** What they said with their answer. */
  comment: string | null
  /** Another time that someone who was invited would like. */
  proposedTime: ProposedTime | null
  /** Whether they came. `null` until a host says. */
  attended: boolean | null
  /** A host asks them to move it. A `maybe` keeps the old time, and a `no` has freed it. */
  rescheduleRequest: { answer: "maybe" | "no"; comment: string | null; proposedTime: ProposedTime | null } | null
  canReschedule: boolean
  canCancel: boolean
}

/** Someone to tell about an event besides its hosts, in a message. */
export type Person<AdditionalFields = unknown> = {
  bookingId: string
  userId: string | null
  name: string | null
  email: string | null
  timeZone: string | null
  status: BookingStatus
  /** What they said to an invitation. */
  answer: Answer | null
  additionalFields: AdditionalFields | null
  canReschedule: boolean
  canCancel: boolean
}

/** Someone to tell about a series, with the dates the message is about that they're in. */
export type PersonInSeries<AdditionalFields = unknown> = Person<AdditionalFields> & { eventIds: string[] }

/** Someone in an event. For anyone but its hosts and managers, there's only the `id` and the `name`. */
export type Attendee<AdditionalFields = unknown> = {
  id: string
  name: string | null
  status: BookingStatus | null
  bookingId: string | null
  userId: string | null
  email: string | null
  timeZone: string | null
  isInvited: boolean | null
  /** What they filled in when they booked. `null` for someone who was invited, who filled in nothing. */
  additionalFields: AdditionalFields | null
  /** Booking is a yes too. */
  answer: Answer | null
  comment: string | null
  proposedTime: ProposedTime | null
  /** Whether they answered before the event moved to the time it has now. */
  answeredBefore: boolean | null
  /** Until when a host can confirm a request, or they can confirm a place from the waitlist. */
  answerBy: Date | null
  /** Their place on the waitlist, from 1. */
  waitlistPosition: number | null
  attended: boolean | null
}

/** How many people in an event have each status, gave each answer, and came or didn't. `none` is still to be said. */
export type AttendeeCounts = {
  status: Record<BookingStatus, number>
  answer: Record<Answer | "none", number>
  attended: Record<"true" | "false" | "none", number>
}

/**
 * Why someone can't book. `alreadyBooked` is also for whoever asked for a place or waits for one, and `notAllowed` is
 * what the app's own rule says. A date of a series that's `bookedAsWhole` is booked with the others. `closed` is too
 * late to sign up, `started` too late to come, and a series that's `ended` has no dates left. An event type can be
 * `paused` or `archived`.
 */
export type CannotBookReason =
  | "cancelled"
  | "alreadyBooked"
  | "bookedAsWhole"
  | "notAllowed"
  | "archived"
  | "paused"
  | "notOpenYet"
  | "closed"
  | "started"
  | "ended"
  | "full"

/** What the caller can do. */
export type Viewer = {
  /** Their own booking in it. */
  bookingId: string | null
  /** `null` for someone who's only looking. */
  role: "host" | "attendee" | null
  canBook: boolean
  /** Why they can't book it. `null` when they can, and for a booking, which has nothing to book. */
  cannotBookReason: CannotBookReason | null
  /** Whether it's full, and they can wait for a place. */
  canJoinWaitlist: boolean
  canManage: boolean
  canReschedule: boolean
  canCancel: boolean
  /** Whether they can confirm or decline a request that's waiting. */
  canDecide: boolean
  /** Whether something waits for their answer, such as an invitation, or a host who asks for another time. */
  mustAnswer: boolean
}

/** A time that's open to book, or when the people and resources someone asked about are free. */
export type Slot = {
  startTime: Date
  endTime: Date
  /** `null` when it's about people and resources. */
  eventTypeId: string | null
  /** How many can still book it: 1 without a `capacity`. `null` when it's about people and resources. */
  seatsLeft: number | null
}

/** What a host or a resource already has at a time, or when a resource is closed. */
export type Overlap = {
  /** `null` when it's about a resource. */
  userId: string | null
  /** `null` when it's about a host. */
  resourceId: string | null
  startTime: Date
  endTime: Date
  /** `null` when it came from the app's `getBusyTimes`, and when a resource is closed then. */
  eventId: string | null
  title: string | null
  /** The event it's in the way of. */
  forEventId: string
}
