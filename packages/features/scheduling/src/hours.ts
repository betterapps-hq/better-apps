import { addDays, dateAt, datesBetween, dayLength, minutesOf, momentOf, startOfDay, weekdayOf } from "./localTime.js"
import { intersect, merge, subtract, type Range } from "./ranges.js"
import type { DateOverride, WeeklyHours } from "./records.js"
import type { ScheduleRow } from "./schema.js"

type HoursOfDay = readonly (readonly [from: string, to: string])[]

const isAbout = (override: DateOverride, date: string) =>
  override.date === undefined ? override.from <= date && date <= override.to : override.date === date

function hoursOn({ hours, overrides }: Pick<ScheduleRow, "hours" | "overrides">, date: string): HoursOfDay {
  const about = overrides.filter((override) => isAbout(override, date))
  return about.some((override) => override.hours.length === 0) ? [] : (about[0]?.hours ?? hours[weekdayOf(date)] ?? [])
}

function toRanges(hours: HoursOfDay, date: string, timeZone: string): Range[] {
  return hours.map(([from, to]) => ({
    start: momentOf(date, minutesOf(from) ?? 0, timeZone).time,
    end: momentOf(date, minutesOf(to) ?? 0, timeZone).time
  }))
}

/** The days a schedule is closed on purpose, such as a holiday. A weekday without hours isn't one. */
function daysOff({ overrides, timeZone }: ScheduleRow, dates: readonly string[]): Range[] {
  return merge(
    dates
      .filter((date) => overrides.some((override) => override.hours.length === 0 && isAbout(override, date)))
      .map((date) => ({ start: startOfDay(date, timeZone), end: startOfDay(addDays(date, 1), timeZone) }))
  )
}

/** How far back open hours are looked at, to find where a stretch that's open day and night began. */
const lookBack = 8

/** Whose hours count for a host: the schedule they're booked by, and their default one, whose days off count too. */
export type HostHours = { schedule: ScheduleRow; defaultSchedule: ScheduleRow | null; hours: WeeklyHours | null }

/** When a host is open around some time. The ranges can start before it, so slots count from where the hours do. */
export function openRanges(host: HostHours, asked: Range): Range[] {
  const { timeZone } = host.schedule
  const [first, last] = [dateAt(asked.start, timeZone), addDays(dateAt(asked.end, timeZone), 1)]
  const dayBefore = addDays(first, -1)
  const ranges = rangesOn(host, datesBetween(dayBefore, last))
  // Only someone who was open for all of the day before can have opened earlier.
  return ranges[0]?.start === startOfDay(dayBefore, timeZone)
    ? rangesOn(host, datesBetween(addDays(first, -lookBack), last))
    : ranges
}

function rangesOn({ schedule, defaultSchedule, hours }: HostHours, dates: readonly string[]): Range[] {
  const { timeZone } = schedule
  const own = merge(dates.flatMap((date) => toRanges(hoursOn(schedule, date), date, timeZone)))
  const narrowed =
    hours === null
      ? own
      : intersect(own, merge(dates.flatMap((date) => toRanges(hours[weekdayOf(date)] ?? [], date, timeZone))))
  return defaultSchedule === null || defaultSchedule.id === schedule.id
    ? narrowed
    : subtract(narrowed, daysOff(defaultSchedule, dates))
}

/**
 * Where the slots of a range count from on a day. It's the start of the range. One that has been open for a week or more,
 * day and night, counts from each midnight instead, so the times don't depend on which days someone asks about.
 */
const originOn = ({ start }: Range, midnight: number) =>
  start < midnight - (lookBack - 1) * dayLength ? midnight : start

/** Where slots count from in the range that has all of some time, or `null` when none does. */
export function originOf(ranges: readonly Range[], { start, end }: Range, timeZone: string): number | null {
  const range = ranges.find((open) => open.start <= start && end <= open.end)
  return range ? originOn(range, startOfDay(dateAt(start, timeZone), timeZone)) : null
}

/** When slots start in some open ranges. */
export function slotStarts(
  ranges: readonly Range[],
  window: Range,
  { duration, interval, timeZone }: { duration: number; interval: number; timeZone: string }
): number[] {
  const starts: number[] = []
  for (const date of datesBetween(dateAt(window.start, timeZone), dateAt(window.end, timeZone))) {
    const midnight = startOfDay(date, timeZone)
    const day = {
      start: Math.max(midnight, window.start),
      end: Math.min(startOfDay(addDays(date, 1), timeZone), window.end)
    }
    for (const range of ranges) {
      if (range.end <= day.start || range.start >= day.end) {
        continue
      }
      const origin = originOn(range, midnight)
      const first = origin + Math.max(0, Math.ceil((day.start - origin) / interval)) * interval
      for (let start = first; start < day.end && start + duration <= range.end; start += interval) {
        starts.push(start)
      }
    }
  }
  return starts
}
