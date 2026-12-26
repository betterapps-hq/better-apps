// When a waitlist closes, and what ends then. It's worked out from the event each time, so nobody's row has to change
// when the event moves.
import { minute } from "./localTime.js"
import type { BookingStatus, EndingRule, Waitlist } from "./records.js"
import type { EventRow, SeriesRow } from "./schema.js"

type Dated = Pick<EventRow, "startTime" | "settings">

/** What says when a waitlist closes. */
export type HasWaitlist = {
  event: Dated
  /** What it's a date of. A series booked as a whole has one waitlist, for all of its dates. */
  series: { series: Pick<SeriesRow, "bookedAsWhole" | "firstStartTime" | "lastStartTime" | "settings"> } | null
}

const closesBefore = (start: number, waitlist: Waitlist | null): Date | null =>
  waitlist && new Date(start - waitlist.closeBefore * minute)

/**
 * When the waitlist of a series booked as a whole closes: some time before its first date, or before its `closesAt`
 * when that's later. It never outlasts the dates. `null` without one.
 */
export function seriesWaitlistCloses({
  firstStartTime,
  lastStartTime,
  settings: { closesAt, waitlist }
}: Pick<SeriesRow, "firstStartTime" | "lastStartTime" | "settings">): Date | null {
  const start = Math.max(firstStartTime.getTime(), closesAt === null ? -Infinity : Date.parse(closesAt))
  const closes = closesBefore(start, waitlist)
  return closes && closes > lastStartTime ? lastStartTime : closes
}

/** When the waitlist that an event has, or that its series has, closes. `null` without one. */
export const waitlistCloses = ({ event, series }: HasWaitlist): Date | null =>
  series?.series.bookedAsWhole
    ? seriesWaitlistCloses(series.series)
    : closesBefore(event.startTime.getTime(), event.settings.waitlist)

/** Whether nobody waits any more. It also closes when a host turns it off. */
export const isWaitlistClosed = (closes: Date | null, now: Date): boolean => closes === null || closes <= now

type Has = { status: BookingStatus | "replaced" | null; answerBy: Date | null }

/** Whether someone is on a waitlist, or still has to confirm a place from it. */
export const isOnWaitlist = (status: Has["status"]): boolean => status === "offered" || status === "waitlisted"

/** Which rule ended what someone has, also before anything saved that. `null` while nothing did. */
export function ruleThatEnded({ status, answerBy }: Has, closes: Date | null, now: Date): EndingRule | null {
  const hasRunOut = answerBy !== null && answerBy <= now
  switch (status) {
    case "pending":
      return hasRunOut ? "noAnswer" : null
    case "waitlisted":
      return isWaitlistClosed(closes, now) ? "waitlistClosed" : null
    case "offered":
      if (hasRunOut && (closes === null || answerBy < closes)) {
        return "notConfirmed"
      }
      return isWaitlistClosed(closes, now) ? "waitlistClosed" : null
    default:
      return null
  }
}
