import type { BookedDate } from "../scheduling/types"

export interface BookingStatus {
  label: string
  tone: "brand" | "neutral" | "warning" | "destructive"
}

/** What to call a booked date's status on the host's pages. */
export function bookingStatus(
  { status, attended, end }: Pick<BookedDate, "status" | "attended" | "end">,
  isAskedToMove: boolean,
  now: string
): BookingStatus {
  if (status === "cancelled") {
    return { label: "Cancelled", tone: "destructive" }
  }
  if (status === "declined") {
    return { label: "Declined", tone: "destructive" }
  }
  if (attended !== null) {
    return attended ? { label: "Came", tone: "neutral" } : { label: "Didn’t come", tone: "neutral" }
  }
  if (end <= now) {
    return { label: "Over", tone: "neutral" }
  }
  if (status === "pending") {
    return { label: "To confirm", tone: "warning" }
  }
  if (status === "waitlisted") {
    return { label: "On the waitlist", tone: "warning" }
  }
  return isAskedToMove ? { label: "Asked to move", tone: "warning" } : { label: "Confirmed", tone: "brand" }
}
