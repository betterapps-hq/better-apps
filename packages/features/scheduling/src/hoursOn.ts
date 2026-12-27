// The hours of one day. The server holds bookings to them, and an app's pages show the same ones.
import { weekdayOf } from "./localTime.js"
import type { DateOverride, Schedule } from "./records.js"

export type HoursOnDate = {
  /** When it's open, such as `[["10:00", "14:00"]]`. An empty list is closed. */
  hours: readonly (readonly [from: string, to: string])[]
  /** What the date's own hours are for, such as a holiday's name. `null` for the usual ones. */
  note: string | null
}

/** The override that counts on a date. A day off goes before other hours. */
export function overrideOn(overrides: readonly DateOverride[], date: string): DateOverride | undefined {
  const about = overrides.filter((override) =>
    override.date === undefined ? override.from <= date && date <= override.to : override.date === date
  )
  return about.find(({ hours }) => hours.length === 0) ?? about[0]
}

/**
 * The hours of a schedule on a date such as `2027-12-25`, in its own time zone: what an override says for that date, or
 * else what the week does.
 */
export function hoursOn({ hours, overrides }: Pick<Schedule, "hours" | "overrides">, date: string): HoursOnDate {
  const override = overrideOn(overrides, date)
  return { hours: override?.hours ?? hours[weekdayOf(date)] ?? [], note: override?.note ?? null }
}
