// When a building is open, in words. Scheduling keeps the hours, and holds bookings to them.
import type { Schedule } from "@better-apps/scheduling"
import { addDays, format, parseISO } from "date-fns"
import { datesOf, type HoursChange } from "../availability/hoursForm"
import type { TimeRange } from "../availability/moreHours"
import { formatRange, inZone, isoDate } from "../lib/dates"
import { weekdayName, weekdayOf, weekdays, type Weekday } from "../lib/weekdays"
import { joinNames } from "../lib/words"
import { formatDayHours, formatShortClock } from "../times/clock"

export type OpeningHours = Pick<Schedule, "timeZone" | "hours" | "overrides">

/** What was changed for a date such as `2027-02-15`, if anything was. */
export function changeOn({ overrides }: Pick<OpeningHours, "overrides">, date: string): HoursChange | undefined {
  const changes = overrides.filter((change) => {
    const { from, to } = datesOf(change)
    return from <= date && date <= to
  })
  // A day off goes before other hours on the same day, like it does for scheduling.
  return changes.find((change) => !change.hours.length) ?? changes[0]
}

/** When it's open on a date such as `2027-02-15`: what was changed for that date, or else its weekday's hours. */
export const hoursOn = (place: OpeningHours, date: string): readonly TimeRange[] =>
  changeOn(place, date)?.hours ?? place.hours[weekdayOf(parseISO(date))] ?? []

/** How far ahead to look for when it opens again. */
const daysAhead = 60

/** The day it opens again, such as "tomorrow", "Monday" or "Feb 22". */
function whenIn(days: number, day: Date): string {
  if (days === 1) {
    return "tomorrow"
  }
  return days < 7 ? format(day, "EEEE") : format(day, "MMM d")
}

/** Whether it's open, and until when, such as "Open until 7 PM" or "Opens tomorrow at 9 AM". */
export function openNow(place: OpeningHours, now: Date): { isOpen: boolean; words: string } {
  const local = inZone(now, place.timeZone)
  const time = format(local, "HH:mm")
  const today = hoursOn(place, isoDate(local))
  const current = today.find(([from, to]) => from <= time && time < to)
  if (current) {
    const [from, to] = current
    const isAllDay = from === "00:00" && to === "24:00"
    return { isOpen: true, words: isAllDay ? "Open all day" : `Open until ${formatShortClock(to)}` }
  }
  const later = today.find(([from]) => from > time)
  if (later) {
    return { isOpen: false, words: `Opens at ${formatShortClock(later[0])}` }
  }
  for (let days = 1; days < daysAhead; days++) {
    const day = addDays(local, days)
    const [first] = hoursOn(place, isoDate(day))
    if (first) {
      return { isOpen: false, words: `Opens ${whenIn(days, day)} at ${formatShortClock(first[0])}` }
    }
  }
  return { isOpen: false, words: "Closed" }
}

/** Some days of the week, such as "Mon to Fri" or "Mon, Wed and Fri". */
function describeDays(days: readonly Weekday[]): string {
  if (days.length === weekdays.length) {
    return "Every day"
  }
  const runs: Weekday[][] = []
  for (const day of days) {
    const run = runs.at(-1)
    if (run && weekdays.indexOf(day) === weekdays.indexOf(run.at(-1)!) + 1) {
      run.push(day)
    } else {
      runs.push([day])
    }
  }
  const short = (day: Weekday) => weekdayName(day).slice(0, 3)
  return joinNames(
    runs.flatMap((run) => (run.length > 2 ? `${short(run[0]!)} to ${short(run.at(-1)!)}` : run.map(short)))
  )
}

/** Its usual week, such as "Mon to Fri, 9 AM to 7 PM. Sat, 9 AM to 2 PM". */
export function describeWeek({ hours }: Pick<OpeningHours, "hours">): string {
  const open = weekdays.filter((day) => hours[day]?.length)
  const days = Map.groupBy(open, (day) => formatDayHours(hours[day]!))
  return Array.from(days, ([times, own]) => `${describeDays(own)}, ${times}`).join(". ") || "No opening hours yet"
}

export interface ComingChange extends ReturnType<typeof datesOf> {
  change: HoursChange
}

/** The dates that differ from its usual week and aren't over, the soonest first. */
export function changesAhead({ overrides, timeZone }: OpeningHours, now: Date): ComingChange[] {
  const today = isoDate(inZone(now, timeZone))
  return overrides
    .map((change) => ({ change, ...datesOf(change) }))
    .filter(({ to }) => to >= today)
    .toSorted((one, other) => one.from.localeCompare(other.from))
}

/** Such as "Closed Feb 15 to 21, half-term", or "Closes at 1 PM on Sat, Jan 23, student concert". */
export function describeChange({ hours }: OpeningHours, { change, from, to }: ComingChange): string {
  const dates = formatRange(from, to)
  const note = change.note ? `, ${change.note}` : ""
  if (!change.hours.length) {
    return `Closed ${dates}${note}`
  }
  const usual = hours[weekdayOf(parseISO(from))] ?? []
  const [[opens, closes]] = change.hours as [TimeRange]
  const onlyCloses = change.hours.length === 1 && usual.length === 1 && usual[0]![0] === opens && usual[0]![1] > closes
  return onlyCloses && from === to
    ? `Closes at ${formatShortClock(closes)} on ${dates}${note}`
    : `Open ${formatDayHours(change.hours)}, ${dates}${note}`
}

/** When it's closed, such as "Closed Sundays and Feb 15 to 21", or its usual week when it never is. */
export function describeClosed(place: OpeningHours, now: Date): string {
  const days = weekdays.filter((day) => !place.hours[day]?.length)
  const next = changesAhead(place, now).find(({ change }) => !change.hours.length)
  const closed = [
    ...(days.length < 4 ? days.map((day) => `${weekdayName(day)}s`) : []),
    ...(next ? [formatRange(next.from, next.to)] : [])
  ]
  return closed.length ? `Closed ${joinNames(closed)}` : describeWeek(place)
}
