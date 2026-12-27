// Whether a room can be had at a time. Scheduling has the last word when something is saved. This is so a host sees it
// while they're still picking.
import { addDays, format, startOfDay } from "date-fns"
import type { TimeRange } from "../availability/moreHours"
import { formatTimes, inZone, isoDate } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { formatDayHours, formatShortClock } from "../times/clock"
import { changeOn, hoursOn } from "./openingHours"
import type { PlacedRoom } from "./useLocations"

/** When something is that needs a room. */
export interface Stretch {
  start: Date
  end: Date
}

/** Why a room can't be had at a time. */
export interface InTheWay {
  isClosed: boolean
  /** Such as "Beginner guitar, 6:00 to 7:30 PM", or "The Annex is closed, Easter". */
  words: string
}

/** What keeps something out of a building on a day, such as "closes at 7 PM". */
function describeHours(ranges: readonly TimeRange[], start: string, note: string | null): string {
  const [first] = ranges
  if (!first) {
    return `is closed${note ? `, ${note}` : ""}`
  }
  if (start < first[0]) {
    return `opens at ${formatShortClock(first[0])}`
  }
  return ranges.length === 1 ? `closes at ${formatShortClock(first[1])}` : `is only open ${formatDayHours(ranges)}`
}

/** Why a building isn't open for all of a time, or `null` when it is. */
function whyClosed({ name, schedule }: PlacedRoom["location"], { start, end }: Stretch): string | null {
  const until = inZone(end, schedule.timeZone)
  let from: Date = inZone(start, schedule.timeZone)
  while (from < until) {
    const midnight = startOfDay(addDays(from, 1))
    const date = isoDate(from)
    const ranges = hoursOn(schedule, date).toSorted()
    const last = until < midnight ? format(until, "HH:mm") : "24:00"
    // Goes on for as long as one part of the day follows the other.
    const open = ranges.reduce(
      (time, [opens, closes]) => (opens <= time && time < closes ? closes : time),
      format(from, "HH:mm")
    )
    if (open < last) {
      return `${name} ${describeHours(ranges, format(from, "HH:mm"), changeOn(schedule, date)?.note ?? null)}`
    }
    from = midnight
  }
  return null
}

/** What a room has, the soonest first. */
export const usesOf = ({ id }: { id: string }, events: readonly CalendarEvent[]) =>
  events.filter(({ resourceIds }) => resourceIds.includes(id))

/** Why a room can't be had at a time, from what it `uses` around then, or `null` when it's free. */
export function inTheWay({ location }: PlacedRoom, uses: readonly CalendarEvent[], stretch: Stretch): InTheWay | null {
  const closed = whyClosed(location, stretch)
  if (closed) {
    return { isClosed: true, words: closed }
  }
  const use = uses.find(
    ({ startTime, endTime }) => new Date(startTime) < stretch.end && new Date(endTime) > stretch.start
  )
  return (
    (use && {
      isClosed: false,
      words: `${use.title}, ${formatTimes(use.startTime, use.endTime, location.schedule.timeZone)}`
    }) ??
    null
  )
}
