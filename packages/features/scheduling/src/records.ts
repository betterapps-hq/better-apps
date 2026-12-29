// What the calls return, and what the app's rules and messages get. Dates are `Date`s on the server and ISO text in a
// browser.

/** Ranges of local time for each day, such as `{ MO: [["09:00", "12:00"], ["13:00", "17:00"]] }`. */
export type WeeklyHours = {
  [Day in "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU"]?: readonly (readonly [from: string, to: string])[] | undefined
}

/** Other hours on one date, or on every date from one to another. Without any, it's a day off. */
export type DateOverride = {
  /** The hours on those dates, such as `[["10:00", "14:00"]]`. An empty list is a day off. */
  hours: readonly (readonly [from: string, to: string])[]
  /** What it's for, such as a holiday's name. */
  note?: string | null | undefined
} & (
  | {
      /** The date, such as `2027-12-25`. */
      date: string
      from?: undefined
      to?: undefined
    }
  | {
      date?: undefined
      /** The first date, such as `2027-12-25`. */
      from: string
      /** The last date, which is part of it too. */
      to: string
    }
)

/** The hours a person can be booked, or when a location is open. */
export type Schedule = {
  /** The schedule's id. */
  id: string
  /** Whose they are, or `null` for a location's. */
  userId: string | null
  /** A location's organization. `null` for a person's, which count in every organization they're in. */
  orgId: string | null
  /** What people see it called. */
  name: string
  /** The time zone the hours are in, such as `Europe/London`. */
  timeZone: string
  /** The hours on each day of the week. A day that's left out has none. */
  hours: WeeklyHours
  /** Other hours on some dates, or days off. */
  overrides: readonly DateOverride[]
  /** The most they host in a day, of everything. It only counts on their default schedule. */
  maxPerDay: number | null
  /** Whether event types use it unless they name another. */
  isDefault: boolean
  /** When it was made. */
  createdAt: Date
}

/** Something that only one event can use at a time, such as a room. What it is, only the app knows. */
export type Resource = {
  /** The resource's id. */
  id: string
  /** The organization it's in, or `null` in an app without them. */
  orgId: string | null
  /** The schedule that says when it's open, or `null` when that's always. */
  scheduleId: string | null
}

/** Counted from the start, or from the end. */
export type Reminder = {
  /** Who is reminded. */
  recipient: "hosts" | "attendees"
} & (
  | {
      /** Minutes before it starts. */
      minutesBeforeEvent: number
      minutesAfterEvent?: undefined
    }
  | {
      /** Minutes after it ends. */
      minutesAfterEvent: number
      minutesBeforeEvent?: undefined
    }
)

/** Who hosts. What isn't known, or isn't for whoever asks, is `null`. */
export type Host = {
  /** Their id, as a user. */
  userId: string
  /** What people call them. */
  name: string | null
  /** The address of their picture. */
  image: string | null
  /** Their email address. */
  email: string | null
  /** Their time zone, such as `Europe/London`. */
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
  /**
   * The most people one event takes. When it's `null`, a time that's booked from an event type is for one booking, and
   * an event that a host made takes as many as one event can have.
   */
  capacity: number | null
  /** Whether a booking waits for a host to say yes. */
  requiresConfirmation: boolean
  /** The minutes a host has to answer. Without it, a request waits until the start. */
  confirmWithin: number | null
  /** Minutes before the start until which whoever booked can move it. */
  minimumRescheduleNotice: number
  /** Minutes before the start until which whoever booked can cancel it. */
  minimumCancellationNotice: number
  /** Whether whoever booked can't move it. Its hosts and managers still can. */
  disableRescheduling: boolean
  /** Whether whoever booked can't cancel it. Its hosts and managers still can. */
  disableCancelling: boolean
  /** When its hosts and the people in it are reminded. */
  reminders: readonly Reminder[]
  /** Whether the people in it don't get its hosts' email addresses. */
  hideHostEmail: boolean
  /** Whether the people in it see each other's names. */
  showAttendees: boolean
  /** Whether everyone who can see it sees its `location`, and not only who has a place. */
  isLocationPublic: boolean
  /** Minutes before the start that booking closes. */
  minimumBookingNotice: number
  /** When booking opens, or `null` when it's open from the start. */
  opensAt: Date | null
  /** When booking closes, or `null` without such a moment. */
  closesAt: Date | null
  /** Whether anyone can see and book it, also without an account. */
  isPublic: boolean
}

/** How people wait for a place in something that's full. Lengths are in minutes. */
export type Waitlist = {
  /** How many people can wait. */
  size: number
  /** Whether someone has to confirm a place before it's theirs. Without it, they get it at once. */
  mustConfirm: boolean
  /** How many minutes they have to confirm it. */
  confirmWithin: number
  /** How many minutes before the start it closes. */
  closeBefore: number
}

/** Something people can book again and again, such as "Intro call". */
export type EventType<Data = unknown> = SharedSettings & {
  /** The event type's id. */
  id: string
  /** The organization it's for, or `null` in an app without them. */
  orgId: string | null
  /** What people see it called. */
  title: string
  /** What it's about, as text. */
  description: string | null
  /** Where it is, as text. `null` for anyone but its hosts and managers, unless it `isLocationPublic`. */
  location: string | null
  /** Who can host it. */
  hosts: EventTypeHost[]
  /** How its hosts share the bookings. */
  availabilityMethod: AvailabilityMethod
  /** The hours of the location it's at. `null` without one, and for anyone but its hosts and managers. */
  scheduleId: string | null
  /** What each event that's booked from it uses, such as a room. Empty for anyone who isn't told the `location`. */
  resourceIds: string[]
  /** How many minutes it lasts. */
  durationMinutes: number
  /** Minutes from one start time to the next. `null` is as long as it lasts. */
  intervalMinutes: number | null
  /** Minutes kept free before it. */
  bufferBefore: number
  /** Minutes kept free after it. */
  bufferAfter: number
  /** How many days ahead it can be booked. */
  availableDaysInFuture: number
  /** How many of these a host takes in a day, or `null` without a limit. */
  maxPerDay: number | null
  /** When it can be booked, inside each host's own hours. `null` is all of those. */
  hours: WeeklyHours | null
  /** How someone's own appointments repeat, such as `FREQ=WEEKLY`. */
  recurrence: string | null
  /** How many dates someone can book at once, when it has a `recurrence`. */
  maxOccurrences: number
  /** Whether it takes no new bookings for now. */
  isPaused: boolean
  /** Whether it takes no new bookings and is out of the list. */
  isArchived: boolean
  /** The app's own data. */
  metadata: Data
  /** When it was made. */
  createdAt: Date
  /** When it was last changed. */
  updatedAt: Date
}

/** Who or what ended something. What isn't known, or isn't for whoever asks, is `null`. */
export type EndedBy = {
  /**
   * `attendee` is whoever booked, `user` anyone else who's signed in, `app` its own server code, and `system` a rule.
   */
  type: "attendee" | "user" | "app" | "system"
  /** Their id, when they're signed in. */
  userId: string | null
  /** What people call them. */
  name: string | null
  /** Which rule ended it, for `system`. */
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

/** Another time that someone would like. */
export type ProposedTime = {
  /** When it would start. */
  startTime: Date
  /** When it would end. */
  endTime: Date
}

/** What someone booked. */
export type Booking<AdditionalFields = unknown> = {
  /** The booking's id. */
  id: string
  /** The organization it's in, or `null` in an app without them. */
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
  /** Who booked it, or who it's for, as a user. `null` without an account. */
  userId: string | null
  /** What people call them. */
  name: string | null
  /** Their email address. */
  email: string | null
  /** Their time zone, such as `Europe/London`. */
  timeZone: string | null
  /** Whether a host asked them to come, and they didn't book it themselves. */
  isInvited: boolean
  /** What a host wrote with the invitation. */
  invitationComment: string | null
  /** What they filled in when they booked. `null` for someone who was invited, who filled in nothing. */
  additionalFields: AdditionalFields | null
  /** When it was made. */
  createdAt: Date
  /** When it was last changed. */
  updatedAt: Date
}

type EventRecord<Data> = SharedSettings & {
  /** `null` when nobody can wait for a place. */
  waitlist: Waitlist | null
  /** The event's id. */
  id: string
  /** The organization it's in, or `null` in an app without them. */
  orgId: string | null
  /** The event type it was booked from. `null` for what a host made. */
  eventTypeId: string | null
  /** The series it's a date of. `null` for something that doesn't repeat. */
  seriesId: string | null
  /** The start that the rule of its series gave it. It stays when only this date moves. */
  originalStartTime: Date | null
  /** Whether people sign up for the whole series, and not for a date. */
  bookedAsWhole: boolean
  /** What people see it called. */
  title: string
  /** What it's about, as text. */
  description: string | null
  /**
   * Where it is, as text. `null` for someone who only looks, or who gave up their place, unless it `isLocationPublic`.
   */
  location: string | null
  /** When it starts. */
  startTime: Date
  /** When it ends. */
  endTime: Date
  /** Its time zone, such as `Europe/London`. */
  timeZone: string
  /** Who hosts it. */
  hosts: Host[]
  /** What it uses, such as a room. Empty for anyone who isn't told the `location`. */
  resourceIds: string[]
  /** How many people have a place. */
  coming: number
  /** How many more people can get in. `0` for a time that one person booked, and while someone is waiting. */
  seatsLeft: number
  /** How many people are waiting for a place. */
  waitlisted: number
  /** Goes up with every change, for a calendar file. */
  sequence: number
  /** The app's own data. */
  metadata: Data | null
  /** When it was made. */
  createdAt: Date
  /** When it was last changed. */
  updatedAt: Date
}

/** One thing at one time, with its hosts and attendees. */
export type ScheduledEvent<Data = unknown, AdditionalFields = unknown> = EventRecord<Data> & {
  /** Whether it's on. */
  status: EventStatus
  /** What someone typed when it was last changed, moved or cancelled. */
  reason: string | null
  /** Who or what cancelled it. `null` while it's on. */
  endedBy: EndedBy | null
  /** The booking that made it, for someone who can see it. `null` with a `capacity`, and when a host made it. */
  booking: Booking<AdditionalFields> | null
}

/** Something that repeats, such as a class on Tuesdays. Each of its dates is an event of its own. */
export type EventSeries<Data = unknown> = SharedSettings & {
  /** For the series when it's booked as a whole, and otherwise for each date. `null` when nobody can wait. */
  waitlist: Waitlist | null
  /** The series' id. */
  id: string
  /** The organization it's in, or `null` in an app without them. */
  orgId: string | null
  /** The event type of appointments that repeat. `null` for what a host made. */
  eventTypeId: string | null
  /** `cancelled` once every one of its dates is. */
  status: EventStatus
  /** What people see it called. */
  title: string
  /** What it's about, as text. */
  description: string | null
  /** Where it is, as text. `null` for someone who only looks, unless it `isLocationPublic`. */
  location: string | null
  /** The `RRULE` that says on which days. */
  recurrence: string
  /** The days it leaves out, such as `2027-12-25`. */
  excludedDates: string[]
  /** The start of the rule's first date. */
  startTime: Date
  /** Its time zone, such as `Europe/London`. */
  timeZone: string
  /** How many minutes each date lasts. */
  durationMinutes: number
  /** Who hosts the dates that are added to it. Each date has its own hosts too. */
  hosts: Host[]
  /** What those dates use, such as a room. Each date has its own too. Empty without the `location`, as on a date. */
  resourceIds: string[]
  /** Whether people sign up for all of it, and not for a date. */
  bookedAsWhole: boolean
  /** How many more people can get in. `null` when people book it by the date, since each has its own seats. */
  seatsLeft: number | null
  /** How many people are waiting for a place. `null` when people book it by the date. */
  waitlisted: number | null
  /** The start of its first date that's on. */
  firstStartTime: Date
  /** The start of its last date that's on. One with no end has its dates a year ahead. */
  lastStartTime: Date
  /** The app's own data. */
  metadata: Data | null
  /** When it was made. */
  createdAt: Date
  /** When it was last changed. */
  updatedAt: Date
}

/** One of a booking's events. Its `status`, `reason` and `endedBy` are the booking's. */
export type BookingEvent<Data = unknown> = EventRecord<Data> & {
  /** Where the booking stands on this date. */
  status: BookingStatus
  /** Their place on the waitlist, from 1. `null` when they aren't waiting. */
  waitlistPosition: number | null
  /** Until when a host can confirm it, or they can confirm a place from the waitlist. `null` when nobody has to. */
  answerBy: Date | null
  /** Why it ended for this booking. */
  reason: string | null
  /** Who or what ended it for this booking. */
  endedBy: EndedBy | null
  /** Whether they said they're coming. `null` until they do. */
  answer: Answer | null
  /** What they said with their answer. */
  comment: string | null
  /** Another time that someone who was invited would like. */
  proposedTime: ProposedTime | null
  /** Whether they came. `null` until a host says. */
  attended: boolean | null
  /**
   * A host asks them to move it. A `maybe` keeps the old time, and a `no` has freed it. After a `maybe`, a `yes` with
   * `answerBookingEvent` keeps the time for good.
   */
  rescheduleRequest: {
    /** Whether they keep the old time until they move it. */
    answer: "maybe" | "no"
    /** What the host said with it. */
    comment: string | null
    /** Another time that the host offered. */
    proposedTime: ProposedTime | null
  } | null
  /** Whether the caller can move it. */
  canReschedule: boolean
  /** Whether the caller can cancel it. */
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
  /** Tells them apart from the others in the list. */
  id: string
  /** What people call them. */
  name: string | null
  /** Where they stand. */
  status: BookingStatus | null
  /** The id of their booking. */
  bookingId: string | null
  /** Their id, as a user. `null` without an account. */
  userId: string | null
  /** Their email address. */
  email: string | null
  /** Their time zone, such as `Europe/London`. */
  timeZone: string | null
  /** Whether a host asked them to come. */
  isInvited: boolean | null
  /** What they filled in when they booked. `null` for someone who was invited, who filled in nothing. */
  additionalFields: AdditionalFields | null
  /** Whether they said they're coming. Booking is a yes too. */
  answer: Answer | null
  /** What they said with their answer. */
  comment: string | null
  /** Another time that they would like. */
  proposedTime: ProposedTime | null
  /** Whether they answered before the event moved to the time it has now. */
  answeredBefore: boolean | null
  /** Until when a host can confirm a request, or they can confirm a place from the waitlist. */
  answerBy: Date | null
  /** Their place on the waitlist, from 1. */
  waitlistPosition: number | null
  /** Whether they came. `null` until a host says. */
  attended: boolean | null
}

/** How many people in an event have each status, gave each answer, and came or didn't. `none` is still to be said. */
export type AttendeeCounts = {
  /** How many people have each status. */
  status: Record<BookingStatus, number>
  /** How many gave each answer. `none` is whoever hasn't. */
  answer: Record<Answer | "none", number>
  /** How many came, by `true`, `false` and `none` for whoever nobody has marked. */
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
  /** What they are in it. `null` for someone who's only looking. */
  role: "host" | "attendee" | null
  /** Whether they can book it. */
  canBook: boolean
  /** Why they can't book it. `null` when they can, and for a booking, which has nothing to book. */
  cannotBookReason: CannotBookReason | null
  /** Whether it's full, and they can wait for a place. */
  canJoinWaitlist: boolean
  /** Whether they can change it. */
  canManage: boolean
  /** Whether they can move it. */
  canReschedule: boolean
  /** Whether they can cancel it. */
  canCancel: boolean
  /** Whether they can confirm or decline a request that's waiting. */
  canDecide: boolean
  /** Whether something waits for their answer, such as an invitation, or a host who asks for another time. */
  mustAnswer: boolean
}

/** A time that's open to book, or when the people and resources someone asked about are free. */
export type Slot = {
  /** When it starts. */
  startTime: Date
  /** When it ends. */
  endTime: Date
  /** `null` when it's about people and resources. */
  eventTypeId: string | null
  /** How many can still book it: 1 without a `capacity`. `null` when it's about people and resources. */
  seatsLeft: number | null
}

/** Why a resource can't be used at a time: something else has it then, or it's closed. */
export type TakenReason = "taken" | "closed"

/** When a resource can't be used, and why. */
export type ResourceBusyTime = {
  /** The resource that's taken or closed. */
  resourceId: string
  /** When it starts. An event can start before the time that was asked about, and a closed time starts there. */
  startTime: Date
  /** When it ends. An event can end after the time that was asked about, and a closed time ends there. */
  endTime: Date
  /** `taken` when an event uses it, and `closed` outside its hours. */
  reason: TakenReason
  /** The event that uses it. `null` when it's closed, and when the caller can't see it or know where it is. */
  eventId: string | null
  /** What that event is called. `null` when there's no `eventId`. */
  title: string | null
}

/** What a host or a resource already has at a time, or when a resource is closed. */
export type Overlap = {
  /** The host who has it. `null` when it's about a resource. */
  userId: string | null
  /** The resource that's used or closed. `null` when it's about a host. */
  resourceId: string | null
  /** When it starts. */
  startTime: Date
  /** When it ends. */
  endTime: Date
  /**
   * `null` when it came from the app's `getBusyTimes`, when a resource is closed then, and when the caller can't be told
   * what it is.
   */
  eventId: string | null
  /** What it's called, when there's an `eventId`. */
  title: string | null
  /** The event it's in the way of. */
  forEventId: string
}
