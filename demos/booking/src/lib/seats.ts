import type { CalendarEvent } from "./scheduling"

/** How full something is, such as "9 of 12 seats" or "Full, 3 waiting". */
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
    return `${coming} of ${capacity} seats`
  }
  return waitlisted ? `Full, ${waitlisted} waiting` : "Full"
}
