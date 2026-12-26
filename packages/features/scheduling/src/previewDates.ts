import type { When } from "./callInputs.js"
import { refuseInput } from "./errors.js"
import { isDate, isInCalendar, isTimeZone, localTimePattern } from "./localTime.js"
import { readRepeat, readStart } from "./seriesStart.js"

export type PreviewDatesInput = {
  /** The rule, such as `FREQ=WEEKLY;BYDAY=TU,TH`. */
  recurrence: string
  /** The first date: a moment, or a local time in the `timeZone` such as `2027-01-12T18:00`. */
  startTime: When
  timeZone: string
  /** The days to leave out, such as holidays. */
  excludedDates?: readonly string[] | undefined
  /** How many dates to give, when the rule has more. */
  limit?: number | undefined
}

/** A moment has its offset, so the browser's own time zone is never used for one that doesn't. */
const momentPattern = /T.+(?:Z|[+-]\d{2}:\d{2})$/

function startOf(startTime: When, timeZone: string): Date {
  if (typeof startTime === "string" && localTimePattern.test(startTime)) {
    return readStart(startTime, timeZone)
  }
  const isMoment = startTime instanceof Date || momentPattern.test(startTime)
  const moment = new Date(isMoment ? startTime : NaN)
  return isInCalendar(moment)
    ? moment
    : refuseInput("Use a moment, or a local time such as 2027-01-12T18:00.", ["startTime"])
}

/**
 * The next dates of something that repeats, for a form to show before it's saved. They're the ones `createEvent` puts on
 * the calendar, and it refuses the same rules, with a `SchedulingError`. It asks nothing of the server, so it doesn't
 * know who's free.
 */
export function previewDates({
  recurrence,
  startTime,
  timeZone,
  excludedDates = [],
  limit = 10
}: PreviewDatesInput): Date[] {
  if (!isTimeZone(timeZone)) {
    refuseInput("Use a time zone such as Europe/London.", ["timeZone"])
  }
  if (!excludedDates.every(isDate)) {
    refuseInput("Use dates such as 2027-01-05.", ["excludedDates"])
  }
  const start = startOf(startTime, timeZone)
  const { datesOf } = readRepeat({ recurrence: recurrence.trim(), startTime: start, timeZone, excludedDates })
  return limit > 0 ? datesOf({ most: limit }).map((date) => date.startTime) : []
}
