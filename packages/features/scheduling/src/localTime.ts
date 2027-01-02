import { tzOffset } from "@date-fns/tz/tzOffset"

// Calendar dates and local times, and the moments they stand for. A date is text such as `2027-01-05`, and a time of day
// is in minutes after midnight.

export const minute = 60_000
export const dayLength = 24 * 60 * minute

export const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const
export type Weekday = (typeof weekdays)[number]

export function isTimeZone(timeZone: string): boolean {
  try {
    return new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone !== ""
  } catch {
    return false
  }
}

/** Remembers what was worked out, since a month of times for many hosts asks for the same dates thousands of times. */
function remembered<Key, Value>(work: (key: Key) => Value): (key: Key) => Value {
  const known = new Map<Key, Value>()
  return (key) => {
    const before = known.get(key)
    if (before !== undefined) {
      return before
    }
    const value = work(key)
    if (known.size >= 10_000) {
      known.clear()
    }
    known.set(key, value)
    return value
  }
}

const midnightUtc = /* @__PURE__ */ remembered((date: string) => Date.parse(`${date}T00:00:00.000Z`))
const dateOfDay = /* @__PURE__ */ remembered((day: number) => new Date(day * dayLength).toISOString().slice(0, 10))
const dateOf = (time: number) => dateOfDay(Math.floor(time / dayLength))

/** Whether a moment is in the years that dates here are worked out for, which are all written with four digits. */
export const isInCalendar = (time: Date): boolean => time.getUTCFullYear() >= 1000 && time.getUTCFullYear() <= 9000

export function isDate(text: string): boolean {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(text) ? midnightUtc(text) : NaN
  return !Number.isNaN(time) && isInCalendar(new Date(time)) && dateOf(time) === text
}

export function addDays(date: string, days: number): string {
  return dateOf(midnightUtc(date) + days * dayLength)
}

export function weekdayOf(date: string): Weekday {
  return weekdays[new Date(midnightUtc(date)).getUTCDay()] ?? "SU"
}

/**
 * The offsets a day before and a day after a date's midnight, by the date with the zone right behind it. They're the same
 * except around the night the clocks change.
 */
const offsetsAround = /* @__PURE__ */ remembered((dateAndZone: string): readonly [before: number, after: number] => {
  const [midnight, timeZone] = [midnightUtc(dateAndZone.slice(0, 10)), dateAndZone.slice(10)]
  return [
    tzOffset(timeZone, new Date(midnight - dayLength)) * minute,
    tzOffset(timeZone, new Date(midnight + 2 * dayLength)) * minute
  ]
})

/**
 * The moment of a local time. On the night the clocks change, a time that comes twice is the first of the two, and one
 * that's skipped doesn't exist: its moment is as long after the change as the time is after the hour that's missing.
 */
export function momentOf(date: string, minutes: number, timeZone: string): { time: number; exists: boolean } {
  const wall = midnightUtc(date) + minutes * minute
  const [before, after] = offsetsAround(date + timeZone)
  if (before === after) {
    return { time: wall - before, exists: true }
  }
  const found = [wall - before, wall - after].filter(
    (time) => time + tzOffset(timeZone, new Date(time)) * minute === wall
  )
  return found.length === 0 ? { time: wall - before, exists: false } : { time: Math.min(...found), exists: true }
}

export const startOfDay = (date: string, timeZone: string) => momentOf(date, 0, timeZone).time

/** The calendar date it is somewhere at a moment. */
export function dateAt(time: number, timeZone: string): string {
  const guess = dateOf(time)
  const [before, after] = offsetsAround(guess + timeZone)
  return dateOf(time + (before === after ? before : tzOffset(timeZone, new Date(time)) * minute))
}

/** The local time of a moment, such as `2027-01-12T18:00`, as a rule and an input have it. */
export const localTimeAt = (time: Date, timeZone: string): string =>
  new Date(time.getTime() + tzOffset(timeZone, time) * minute).toISOString().slice(0, 16)

/**
 * The moment of a date in something that repeats, when someone picked one of them as a moment. On the night the clocks go
 * back a local time comes twice, and then it's the one they picked.
 */
export const asPicked = (planned: Date, picked: Date, timeZone: string): Date =>
  localTimeAt(planned, timeZone) === localTimeAt(picked, timeZone)
    ? new Date(Math.floor(picked.getTime() / minute) * minute)
    : planned

/** How many days one date is after another. */
export const daysAfter = (date: string, from: string): number =>
  Math.round((midnightUtc(date) - midnightUtc(from)) / dayLength)

/** Every date from one to another, both included. */
export function datesBetween(from: string, to: string): string[] {
  return Array.from({ length: Math.max(0, daysAfter(to, from) + 1) }, (_, index) => addDays(from, index))
}

/** The minutes after midnight in a time such as `09:30`, up to `24:00`, or `null` for anything else. */
export function minutesOf(time: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time)
  if (!match) {
    return null
  }
  const [hours, minutes] = [Number(match[1]), Number(match[2])]
  const total = hours * 60 + minutes
  return minutes < 60 && total <= 24 * 60 ? total : null
}

/** The moment of a local time that was checked before. */
export const momentOfLocal = (text: string, timeZone: string): Date =>
  new Date(momentOf(text.slice(0, 10), minutesOf(text.slice(11, 16)) ?? 0, timeZone).time)

/** A moment as ISO text, with its offset. Without one it would be another moment in each browser. */
const momentPattern =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/

/** The moment in ISO text, or `null` for anything else. A `Date` alone takes February 30 for March 2. */
export function readMoment(text: string): Date | null {
  const date = momentPattern.exec(text)?.[1]
  return date !== undefined && isDate(date) ? new Date(text) : null
}

/** A local date and time without a zone, such as `2027-01-12T18:00`. */
export const localTimePattern = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::00(?:\.0+)?)?$/

/** The moment of a local date and time, or `null` for one that never comes. */
export function readLocalTime(text: string, timeZone: string): Date | null {
  const match = localTimePattern.exec(text)
  const minutes = match?.[2] === undefined ? null : minutesOf(match[2])
  if (!match?.[1] || !isDate(match[1]) || minutes === null || minutes === 24 * 60) {
    return null
  }
  const { time, exists } = momentOf(match[1], minutes, timeZone)
  return exists ? new Date(time) : null
}
