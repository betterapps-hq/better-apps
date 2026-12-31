// Why a room can't be had at a time, in words. Scheduling says when each one is taken or closed, and has the last word
// when something is saved. This is so a host sees it while they're still picking.
import { hoursOn } from "@better-apps/scheduling/client"
import { format, max } from "date-fns"
import { formatTimes, inZone, isoDate } from "../lib/dates"
import type { BusyTime } from "../lib/scheduling"
import { formatDayHours, formatShortClock } from "../times/clock"
import type { OpeningHours } from "./openingHours"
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

/** When a room is taken or closed, the soonest first. */
export const busyIn = ({ id }: { id: string }, busyTimes: readonly BusyTime[]) =>
  busyTimes.filter(({ resourceId }) => resourceId === id)

/** Only when something is in it. */
export const takenIn = (room: { id: string }, busyTimes: readonly BusyTime[]) =>
  busyIn(room, busyTimes).filter(({ reason }) => reason === "taken")

/** What's in a room. Scheduling leaves its name out for someone who can't know it. */
export const nameOf = ({ title }: Pick<BusyTime, "title">) => title ?? "Taken"

/** What a building's hours have to do with a moment that it's closed, such as "closes at 7 PM". */
function describeClosed(schedule: OpeningHours, moment: Date): string {
  const local = inZone(moment, schedule.timeZone)
  const { hours, note } = hoursOn(schedule, isoDate(local))
  const ranges = hours.toSorted()
  const [first] = ranges
  if (!first) {
    return `is closed${note ? `, ${note}` : ""}`
  }
  if (format(local, "HH:mm") < first[0]) {
    return `opens at ${formatShortClock(first[0])}`
  }
  return ranges.length === 1 ? `closes at ${formatShortClock(first[1])}` : `is only open ${formatDayHours(ranges)}`
}

/** Why a room can't be had at a time, from when it's `busy` around then, or `null` when it's free. */
export function inTheWay({ location }: PlacedRoom, busy: readonly BusyTime[], stretch: Stretch): InTheWay | null {
  const { name, schedule } = location
  // Moments in this form sort as text, and a year of a class has too many dates to read each one again.
  const [start, end] = [stretch.start.toISOString(), stretch.end.toISOString()]
  const clashes = busy.filter(({ startTime, endTime }) => startTime < end && endTime > start)
  const closed = clashes.find(({ reason }) => reason === "closed")
  if (closed) {
    return { isClosed: true, words: `${name} ${describeClosed(schedule, max([stretch.start, closed.startTime]))}` }
  }
  const [taken] = clashes
  return taken
    ? { isClosed: false, words: `${nameOf(taken)}, ${formatTimes(taken.startTime, taken.endTime, schedule.timeZone)}` }
    : null
}
