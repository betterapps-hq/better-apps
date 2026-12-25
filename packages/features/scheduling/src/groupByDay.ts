import { dateAt, datesBetween } from "./localTime.js"

type Moment = Date | string

const timeOf = (moment: Moment) => new Date(moment).getTime()

/** A date, and the slots that start on it. */
export type SlotDay<Slot> = { date: string; slots: Slot[] }

/**
 * Groups slots by the date they start on in a time zone, such as the visitor's. Every date from `from` to `to` is there,
 * also with no slots, so a month calendar can gray those out.
 */
export function groupByDay<Slot extends { startTime: Moment }>(
  slots: readonly Slot[],
  { from, to, timeZone }: { from: Moment; to: Moment; timeZone: string }
): SlotDay<Slot>[] {
  const start = timeOf(from)
  // A `to` at midnight is the end of the day before.
  const end = Math.max(start, timeOf(to) - 1)
  const days = new Map(
    datesBetween(dateAt(start, timeZone), dateAt(end, timeZone)).map((date): [string, Slot[]] => [date, []])
  )
  for (const slot of slots) {
    days.get(dateAt(timeOf(slot.startTime), timeZone))?.push(slot)
  }
  return Array.from(days, ([date, found]) => ({ date, slots: found }))
}
