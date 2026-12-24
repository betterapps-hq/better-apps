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

/** The hours a person can be booked. */
export type Schedule = {
  id: string
  userId: string
  name: string
  timeZone: string
  hours: WeeklyHours
  overrides: readonly DateOverride[]
  /** The most they host in a day, of everything. It only counts on their default schedule. */
  maxPerDay: number | null
  isDefault: boolean
  createdAt: Date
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

/** Settings that an event type and its events have. An event keeps its own copy. */
export type SharedSettings = {
  minimumRescheduleNotice: number
  minimumCancellationNotice: number
  disableRescheduling: boolean
  disableCancelling: boolean
  reminders: readonly Reminder[]
  hideHostEmail: boolean
}

/** Something people can book again and again, such as "Intro call". */
export type EventType<Data = unknown> = SharedSettings & {
  id: string
  orgId: string | null
  title: string
  description: string | null
  /** `null` for anyone but its hosts and managers. */
  location: string | null
  hosts: EventTypeHost[]
  availabilityMethod: AvailabilityMethod
  durationMinutes: number
  intervalMinutes: number | null
  bufferBefore: number
  bufferAfter: number
  minimumBookingNotice: number
  availableDaysInFuture: number
  maxPerDay: number | null
  hours: WeeklyHours | null
  opensAt: Date | null
  closesAt: Date | null
  isPublic: boolean
  isPaused: boolean
  isArchived: boolean
  data: Data
  createdAt: Date
  updatedAt: Date
}

/** Who or what ended something. What isn't known, or isn't for whoever asks, is `null`. */
export type EndedBy = {
  /** `attendee` is whoever booked, `user` anyone else who's signed in, `app` its own server code, and `system` a rule. */
  type: "attendee" | "user" | "app" | "system"
  userId: string | null
  name: string | null
  rule: EndingRule | null
}

/** The rules that end something nobody cancelled. */
export type EndingRule = "removed"

export type EventStatus = "scheduled" | "cancelled"
export type BookingStatus = "confirmed" | "cancelled"

/** What someone answered. */
export type Answer = "yes" | "no" | "maybe"

export type ProposedTime = { startTime: Date; endTime: Date }

/** What someone booked. */
export type Booking<AdditionalFields = unknown> = {
  id: string
  orgId: string | null
  status: BookingStatus
  userId: string | null
  name: string | null
  email: string | null
  timeZone: string | null
  additionalFields: AdditionalFields | null
  createdAt: Date
  updatedAt: Date
}

type EventRecord<Data> = SharedSettings & {
  id: string
  orgId: string | null
  eventTypeId: string | null
  title: string
  description: string | null
  /** `null` for someone who only looks, or who gave up their place. */
  location: string | null
  startTime: Date
  endTime: Date
  timeZone: string
  hosts: Host[]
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
  /** The booking that made it, for someone who can see it. */
  booking: Booking<AdditionalFields> | null
}

/** One of a booking's events. Its `status`, `reason` and `endedBy` are the booking's. */
export type BookingEvent<Data = unknown> = EventRecord<Data> & {
  status: BookingStatus
  reason: string | null
  endedBy: EndedBy | null
  answer: Answer | null
  /** What they said with their answer. */
  comment: string | null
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
  additionalFields: AdditionalFields | null
  canReschedule: boolean
  canCancel: boolean
}

/** What the caller can do. */
export type Viewer = {
  /** Their own booking in it. */
  bookingId: string | null
  /** `null` for someone who's only looking. */
  role: "host" | "attendee" | null
  canBook: boolean
  canManage: boolean
  canReschedule: boolean
  canCancel: boolean
  /** Whether something waits for their answer, such as a host who asks for another time. */
  mustAnswer: boolean
}

/** A time that's open to book, or when the people someone asked about are free. */
export type Slot = {
  startTime: Date
  endTime: Date
  /** `null` when it's about people. */
  eventTypeId: string | null
}

/** What a host already has at a time. */
export type Overlap = {
  userId: string
  startTime: Date
  endTime: Date
  /** `null` when it came from the app's `getBusyTimes`. */
  eventId: string | null
  title: string | null
  /** The event it's in the way of. */
  forEventId: string
}
