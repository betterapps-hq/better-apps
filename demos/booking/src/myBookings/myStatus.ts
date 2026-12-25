import type { BookingEvent } from "../lib/scheduling"
import { firstName } from "../lib/words"

interface MyStatus {
  label: string
  tone: "brand" | "neutral" | "warning" | "destructive"
}

/** Whether a date is still to come. */
export const isAhead = ({ status, endTime }: BookingEvent, now: Date) =>
  status !== "cancelled" && status !== "declined" && new Date(endTime) > now

/** What to call a date's status for the guest who booked it. */
export function myStatus(event: BookingEvent, now: Date): MyStatus {
  const { status, endTime, hosts, rescheduleRequest, answer, waitlistPosition } = event
  const host = firstName(hosts[0]?.name ?? "The host")
  switch (status) {
    case "cancelled": {
      return { label: "Cancelled", tone: "destructive" }
    }
    case "declined": {
      return { label: "Declined", tone: "destructive" }
    }
    default: {
      if (new Date(endTime) <= now) {
        return { label: "Done", tone: "neutral" }
      }
    }
  }
  switch (status) {
    case "pending": {
      return { label: `Waiting for ${host}`, tone: "warning" }
    }
    case "waitlisted": {
      return { label: waitlistPosition ? `Waitlist, number ${waitlistPosition}` : "On the waitlist", tone: "warning" }
    }
    case "offered": {
      return { label: "A seat is held for you", tone: "warning" }
    }
    case "invited": {
      return { label: "Invited", tone: "warning" }
    }
    default: {
      if (rescheduleRequest) {
        return { label: `${host} asked to move`, tone: "warning" }
      }
      return answer === "no" ? { label: "You can’t make it", tone: "neutral" } : { label: "Booked", tone: "brand" }
    }
  }
}
