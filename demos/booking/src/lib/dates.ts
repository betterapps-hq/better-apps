// Moments and dates in words. A moment is always shown in someone's time zone, and a date such as `2027-02-15` is the
// same everywhere.
import { TZDate } from "@date-fns/tz"
import { addDays, addMonths, format, isSameDay, isSameMonth, parseISO, startOfWeek } from "date-fns"

export type Moment = Date | string

/** A moment as a clock and calendar in a time zone show it. */
export const inZone = (moment: Moment, timeZone: string) => new TZDate(new Date(moment), timeZone)

/** The moment that it's a time such as `18:30` on a day somewhere. */
export function momentAt(day: Date, time: string, timeZone: string): Date {
  const [hours = 0, minutes = 0] = time.split(":").map(Number)
  const there = new TZDate(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes, timeZone)
  // A plain moment, because one with a time zone writes itself as `+01:00`, which isn't the same text as anyone else's.
  return new Date(there.getTime())
}

/** The midnight that a day starts with somewhere, or the one that many days later. */
export const midnightOf = (day: Date, timeZone: string, later = 0) => momentAt(addDays(day, later), "00:00", timeZone)

/** The Monday of a day's week. */
export const mondayOf = (day: Date) => startOfWeek(day, { weekStartsOn: 1 })

/** Such as `2027-02-15`. */
export const isoDate = (day: Date) => format(day, "yyyy-MM-dd")

/** Such as "3:00 PM". */
export const formatTime = (moment: Moment, timeZone: string) => format(inZone(moment, timeZone), "h:mm a")

/** Such as "6:00 to 7:30 PM", or "11:00 AM to 12:00 PM". */
export function formatTimes(start: Moment, end: Moment, timeZone: string): string {
  const [from, to] = [inZone(start, timeZone), inZone(end, timeZone)]
  return `${format(from, format(from, "a") === format(to, "a") ? "h:mm" : "h:mm a")} to ${format(to, "h:mm a")}`
}

/** Such as "Wed, Jan 13". */
export const formatShortDate = (moment: Moment, timeZone: string) => format(inZone(moment, timeZone), "EEE, MMM d")

/** A day someone picks: such as "Wed, Jan 13", or "Jan 13, 2028" when that could be this year's. */
export const formatPicked = (day: Date, today: Date) =>
  format(day, day < addMonths(today, 11) ? "EEE, MMM d" : "MMM d, yyyy")

/** Such as "Thursday, January 14". */
export const formatLongDate = (moment: Moment, timeZone: string) => format(inZone(moment, timeZone), "EEEE, MMMM d")

/** "Today", or such as "Wed, Jan 13". */
export const formatDay = (moment: Moment, now: Date, timeZone: string) =>
  isSameDay(inZone(moment, timeZone), inZone(now, timeZone)) ? "Today" : formatShortDate(moment, timeZone)

/** One of several dates that share a time: "Today" or such as "Wed, Jan 13", and "Wed, Jan 13, 5:00 PM" at another time. */
export function formatDateOf(moment: Moment, usual: Moment, now: Date, timeZone: string): string {
  const [day, time] = [formatDay(moment, now, timeZone), formatTime(moment, timeZone)]
  return time === formatTime(usual, timeZone) ? day : `${day}, ${time}`
}

/** Such as "January 11 to 17, 2027", or "December 28 to January 3, 2027". */
export function formatWeek(monday: Date): string {
  const sunday = addDays(monday, 6)
  return `${format(monday, "MMMM d")} to ${format(sunday, isSameMonth(monday, sunday) ? "d, yyyy" : "MMMM d, yyyy")}`
}

/** Two days in words: "Feb 15 to 21", "Jan 30 to Feb 2", or "Mon, Feb 15" for one. */
const spanOf = (first: Date, last: Date) =>
  isSameDay(first, last)
    ? format(first, "EEE, MMM d")
    : `${format(first, "MMM d")} to ${format(last, isSameMonth(first, last) ? "d" : "MMM d")}`

/** From one moment's day to another's, such as "Jan 11 to Mar 22". */
export const formatSpan = (first: Moment, last: Moment, timeZone: string) =>
  spanOf(inZone(first, timeZone), inZone(last, timeZone))

/** Dates such as `2027-02-15` in words. */
export const formatRange = (from: string, to: string) => spanOf(parseISO(from), parseISO(to))
