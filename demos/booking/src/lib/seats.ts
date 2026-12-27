import type { CalendarEvent } from "./scheduling"
import { count } from "./words"

/** How full something is, such as "9 of 12 coming" or "Full, 3 waiting". */
export function describeSeats({
  coming,
  capacity,
  seatsLeft,
  waitlisted
}: Pick<CalendarEvent, "coming" | "capacity" | "seatsLeft" | "waitlisted">): string {
  if (capacity === null) {
    return `${coming} coming`
  }
  // A seat that's held for someone is taken too, so it's scheduling that says whether there's one left.
  if (seatsLeft !== 0) {
    return `${coming} of ${capacity} coming`
  }
  return waitlisted ? `Full, ${waitlisted} waiting` : "Full"
}

/** What's left for whoever signs up, such as "3 seats left", or "Open" where there's no limit. */
export const describeSeatsLeft = ({ capacity, seatsLeft }: { capacity: number | null; seatsLeft: number }) =>
  capacity === null ? "Open" : `${count(seatsLeft, "seat")} left`
