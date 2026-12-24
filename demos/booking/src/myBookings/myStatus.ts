import { firstName } from "../lib/words"
import type { MyBooking } from "../scheduling/guest.functions"

interface MyStatus {
  label: string
  tone: "brand" | "neutral" | "warning" | "destructive"
}

/** What to call a date's status for the guest who booked it. */
export function myStatus(date: MyBooking["dates"][number], host: string, now: string): MyStatus {
  const { status, end, moveRequest } = date
  if (status === "cancelled") {
    return { label: "Cancelled", tone: "destructive" }
  }
  if (status === "declined") {
    return { label: "Declined", tone: "destructive" }
  }
  if (end <= now) {
    return { label: "Done", tone: "neutral" }
  }
  if (status === "pending") {
    return { label: `Waiting for ${firstName(host)}`, tone: "warning" }
  }
  if (status === "waitlisted") {
    return { label: "On the waitlist", tone: "warning" }
  }
  return moveRequest
    ? { label: `${firstName(host)} asked to move`, tone: "warning" }
    : { label: "Booked", tone: "brand" }
}
