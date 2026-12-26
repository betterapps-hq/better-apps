/** The most of everything. An app changes any of them with `limits`. */
export type SchedulingLimits = {
  hostsPerEventType: number
  /** The hosts who attend one event. */
  hostsPerEvent: number
  /** The resources that one event uses, and that one `getAvailability` call is about. */
  resourcesPerEvent: number
  /** The people in one event, and the most seats it can have. */
  peoplePerEvent: number
  /** The people who can wait for one event, or for a series booked as a whole. */
  peoplePerWaitlist: number
  /** The event types in one `getAvailability` call. */
  eventTypesPerSearch: number
  /** The days in one `getAvailability` call. */
  daysPerSearch: number
  /** The people in `userIds`, or in `attendeeIds`. */
  peoplePerSearch: number
  /** The people who are invited or marked in one call, or the bookings whose keys are read. */
  peoplePerCall: number
  /** The dates in a series that ends. */
  datesPerSeries: number
  /** How many days ahead a series with no end has its dates on the calendar. */
  daysPlannedAhead: number
  /** The people times the dates in one change to a series. */
  rowsPerChange: number
  remindersPerEvent: number
  /** The date overrides in a schedule. Two weeks off is one. */
  overridesPerSchedule: number
  /** The ranges of hours in one day. */
  rangesPerDay: number
  /** The characters in a `comment`, a `reason` or a `note`. */
  commentLength: number
  /** The bytes in a booking's `additionalFields`. */
  additionalFieldsSize: number
}

/** What they are unless an app changes them. */
export const defaultLimits: SchedulingLimits = {
  hostsPerEventType: 50,
  hostsPerEvent: 10,
  resourcesPerEvent: 10,
  peoplePerEvent: 1000,
  peoplePerWaitlist: 1000,
  eventTypesPerSearch: 10,
  daysPerSearch: 62,
  peoplePerSearch: 20,
  peoplePerCall: 100,
  datesPerSeries: 365,
  daysPlannedAhead: 365,
  rowsPerChange: 1000,
  remindersPerEvent: 5,
  overridesPerSchedule: 100,
  rangesPerDay: 4,
  commentLength: 1000,
  additionalFieldsSize: 16_384
}

// Finding busy times quickly depends on these two, so an app can't change them.
/** The minutes one event can last: 14 days. */
export const longestEvent = 14 * 24 * 60
/** The minutes a break before or after an event can last. */
export const longestBreak = 24 * 60

/** The rows in a page of a list, unless the call says. */
export const pageSize = 50
export const largestPage = 100
