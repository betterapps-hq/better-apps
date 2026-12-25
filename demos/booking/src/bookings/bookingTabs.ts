import type { Booking, BookingEvent } from "../lib/scheduling"

type Status = Booking["status"]

const active: Status[] = ["confirmed", "pending", "offered", "waitlisted", "invited"]
const ended: Status[] = ["cancelled", "declined"]

/** The lists of bookings: which statuses each has, and what it says when there are none. */
export const bookingTabs = [
  {
    id: "upcoming",
    title: "Upcoming",
    status: active,
    empty: "Nothing booked yet. Share a link to your booking page to get your first one."
  },
  { id: "to-confirm", title: "To confirm", status: ["pending"] as Status[], empty: "No requests waiting for you." },
  { id: "past", title: "Past", status: active, empty: "Nothing here yet." },
  { id: "cancelled", title: "Cancelled", status: ended, empty: "Nothing cancelled." }
] as const

export type BookingTab = (typeof bookingTabs)[number]

/** Which of a booking's dates put it in a tab: the next one, or on the last two tabs the latest. */
export function dateInTab({ id, status }: BookingTab, events: readonly BookingEvent[], now: Date) {
  const inTab = events.filter(
    (event) =>
      status.includes(event.status) &&
      (id === "cancelled" || (id === "past" ? new Date(event.startTime) < now : new Date(event.endTime) > now))
  )
  return id === "past" || id === "cancelled" ? inTab.at(-1) : inTab[0]
}
