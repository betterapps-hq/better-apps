// What the scheduling stand-in keeps. Every time is the studio's own local time, as `YYYY-MM-DDTHH:mm`, which sorts and
// compares as text.

/** A day of the week, as calendars name them in repeating rules. */
export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU"

/** From one time of day to another, such as `["09:00", "12:30"]`. */
export type TimeRange = readonly [string, string]

/** Who hosts: always the same person, whoever's turn it is, or all of them at once. */
export type Hosting = "one" | "turns" | "together"

/** Something people book one-on-one, such as a piano lesson. */
export interface EventType {
  kind: "eventType"
  id: string
  slug: string
  title: string
  description: string
  durationMinutes: number
  hosting: Hosting
  hostIds: string[]
  location: string
  /** Minutes between booking and the start. */
  minimumNotice: number
  daysAhead: number
  breakAfter: number
  /** The most for each host in a day, or `null` for no limit. */
  maxPerDay: number | null
  /** Minutes between the times people can pick, or `null` for one after another. */
  startsEvery: number | null
  requiresConfirmation: boolean
  /** The most weekly appointments in one booking. 1 is no repeating. */
  maxOccurrences: number
  canAddFiles: boolean
  isPublic: boolean
}

/** One date of a class. */
export interface ClassDate {
  id: string
  start: string
  end: string
  isCancelled: boolean
  reason: string | null
}

/** A class people sign up for, with its dates. */
export interface ClassSeries {
  kind: "class"
  id: string
  slug: string
  title: string
  hostId: string
  location: string
  capacity: number
  /** Whether people sign up for the whole class rather than for its dates. */
  bookedAsWhole: boolean
  /** What people answer when they sign up, or `null` for nothing. */
  question: string | null
  hasWaitlist: boolean
  isPublic: boolean
  dates: ClassDate[]
}

export type BookedStatus = "pending" | "confirmed" | "waitlisted" | "declined" | "cancelled"

/** One date in a booking. */
export interface BookedDate {
  /** The class date's id, or the appointment's own. */
  id: string
  start: string
  end: string
  status: BookedStatus
  /** Whether they came, or `null` before anyone said. */
  attended: boolean | null
  reason: string | null
  /** When they joined the waitlist. */
  waitingSince: string | null
  /** The time a host asked them to move to. */
  moveRequest: { start: string; comment: string } | null
}

/** What someone booked: an appointment, several weekly ones, or dates of a class. */
export interface Booking {
  kind: "booking"
  id: string
  /** The event type or the class. */
  itemId: string
  name: string
  email: string
  /** The guest's users, one for each browser they've opened it in to change it. */
  userIds: string[]
  hostIds: string[]
  answer: string | null
  dates: BookedDate[]
}

/** Different hours on some dates, or none for time off. */
export interface HoursChange {
  from: string
  to: string
  hours: TimeRange[]
  note: string
}

/** The hours someone can be booked. */
export interface Schedule {
  kind: "schedule"
  id: string
  userId: string
  weekly: Partial<Record<Weekday, TimeRange[]>>
  changes: HoursChange[]
}

/** How many bookings came through a short link. */
export interface LinkBookings {
  kind: "linkBookings"
  id: string
  code: string
  bookings: number
}

export type StandInRecord = EventType | ClassSeries | Booking | Schedule | LinkBookings

/** Everything one organization has. */
export interface Studio {
  eventTypes: EventType[]
  classes: ClassSeries[]
  bookings: Booking[]
  schedules: Schedule[]
  linkBookings: LinkBookings[]
}
