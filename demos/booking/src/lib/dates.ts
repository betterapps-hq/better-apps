// Local dates and times as text: `2027-01-12` and `2027-01-12T15:00`. The server and the browser write them the same
// way, which `Intl` doesn't promise.
import type { Weekday } from "../scheduling/types"

export const weekdays: readonly Weekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]

export const weekdayNames: Record<Weekday, string> = {
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
  SU: "Sunday"
}

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
]

const dayLength = 24 * 60 * 60 * 1000
const noon = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00Z`)

export const dateOf = (local: string) => local.slice(0, 10)
export const timeOf = (local: string) => local.slice(11, 16)
export const at = (date: string, time: string) => `${date}T${time}`

/** The date some days later, or earlier with a negative number. */
export function addDays(date: string, days: number): string {
  return new Date(noon(date).getTime() + days * dayLength).toISOString().slice(0, 10)
}

/** The local time some minutes later. */
export function addMinutes(local: string, minutes: number): string {
  return new Date(Date.parse(`${local}:00Z`) + minutes * 60_000).toISOString().slice(0, 16)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((noon(to).getTime() - noon(from).getTime()) / dayLength)
}

export function weekdayOf(date: string): Weekday {
  return weekdays[(noon(date).getUTCDay() + 6) % 7]!
}

/** The Monday of a date's week. */
export function mondayOf(date: string): string {
  return addDays(date, -weekdays.indexOf(weekdayOf(date)))
}

/** Every date from one to another, both included. */
export function datesFrom(from: string, to: string): string[] {
  return Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, index) => addDays(from, index))
}

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

export function timeAt(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
}

/** A moment as local time in a time zone. */
export function localTime(moment: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(moment)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "00"
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`
}

const clock = (time: string) => {
  const hour = Number(time.slice(0, 2))
  return { text: `${hour % 12 || 12}:${time.slice(3, 5)}`, half: hour < 12 ? "AM" : "PM" }
}

/** Such as "3:00 PM". Takes a time or a local date and time. */
export function formatTime(value: string): string {
  const { text, half } = clock(value.length > 5 ? timeOf(value) : value)
  return `${text} ${half}`
}

/** Such as "6:00 to 7:30 PM", or "11:00 AM to 12:00 PM". */
export function formatTimes(start: string, end: string): string {
  const from = clock(start.length > 5 ? timeOf(start) : start)
  const to = clock(end.length > 5 ? timeOf(end) : end)
  return from.half === to.half
    ? `${from.text} to ${to.text} ${to.half}`
    : `${from.text} ${from.half} to ${to.text} ${to.half}`
}

export const monthName = (date: string) => months[Number(date.slice(5, 7)) - 1]!
const dayNumber = (date: string) => Number(date.slice(8, 10))
export const weekdayName = (date: string) => weekdayNames[weekdayOf(date)]

/** Such as "Wed, Jan 13". */
export function formatShortDate(date: string): string {
  return `${weekdayName(date).slice(0, 3)}, ${monthName(date).slice(0, 3)} ${dayNumber(date)}`
}

/** Such as "Thursday, January 14". */
export function formatLongDate(date: string): string {
  return `${weekdayName(date)}, ${formatMonthDay(date)}`
}

/** Such as "January 14". */
export function formatMonthDay(date: string): string {
  return `${monthName(date)} ${dayNumber(date)}`
}

/** "Today", or such as "Wed, Jan 13". */
export function formatDay(date: string, today: string): string {
  return dateOf(date) === dateOf(today) ? "Today" : formatShortDate(date)
}

/** Such as "January 11 to 17, 2027", or "December 28 to January 3, 2027". */
export function formatWeek(monday: string): string {
  const sunday = addDays(monday, 6)
  const end = monthName(monday) === monthName(sunday) ? String(dayNumber(sunday)) : formatMonthDay(sunday)
  return `${formatMonthDay(monday)} to ${end}, ${sunday.slice(0, 4)}`
}

/** Such as "Feb 15 to 21", "Jan 30 to Feb 2", or one date. */
export function formatRange(from: string, to: string): string {
  if (from === to) {
    return formatShortDate(from)
  }
  const short = (date: string) => `${monthName(date).slice(0, 3)} ${dayNumber(date)}`
  return `${short(from)} to ${from.slice(0, 7) === to.slice(0, 7) ? dayNumber(to) : short(to)}`
}

/** Such as "January 14, 21, 28 and February 4". */
export function formatDates(dates: readonly string[]): string {
  const names = dates.map((date, index) =>
    index > 0 && date.slice(0, 7) === dates[index - 1]!.slice(0, 7) ? String(dayNumber(date)) : formatMonthDay(date)
  )
  return joinNames(names)
}

/** Such as "Ada, Grace and Omar". */
export function joinNames(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}
