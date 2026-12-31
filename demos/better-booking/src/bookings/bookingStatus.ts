import type { BookingEvent } from "../lib/scheduling"

interface StatusWords {
  label: string
  tone: "brand" | "neutral" | "warning" | "destructive"
}

const settled: Partial<Record<BookingEvent["status"], StatusWords>> = {
  cancelled: { label: "Cancelled", tone: "destructive" },
  declined: { label: "Declined", tone: "destructive" }
}

const waiting: Partial<Record<BookingEvent["status"], StatusWords>> = {
  pending: { label: "To confirm", tone: "warning" },
  waitlisted: { label: "On the waitlist", tone: "warning" },
  offered: { label: "Offered a seat", tone: "warning" },
  invited: { label: "Invited", tone: "warning" }
}

/** What to call a booked date's status on the host's pages. */
export function bookingStatus({ status, attended, endTime, rescheduleRequest }: BookingEvent, now: Date): StatusWords {
  const over = { label: "Over", tone: "neutral" } as const
  if (settled[status]) {
    return settled[status]
  }
  if (attended !== null) {
    return { label: attended ? "Came" : "Didn’t come", tone: "neutral" }
  }
  if (new Date(endTime) <= now) {
    return over
  }
  return (
    waiting[status] ??
    (rescheduleRequest ? { label: "Asked to move", tone: "warning" } : { label: "Confirmed", tone: "brand" })
  )
}
