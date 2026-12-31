import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import type { CalendarEvent } from "../lib/scheduling"

interface EventLinkProps {
  event: Pick<CalendarEvent, "id" | "seriesId" | "booking">
  className?: string
  children: ReactNode
}

/** Opens what someone sees on a calendar: a booking beside it, or a date on its class's page. */
export function EventLink({ event: { id, seriesId, booking }, className, children }: EventLinkProps) {
  return booking ? (
    <Link
      to="/"
      search={(previous) => ({ ...previous, booking: booking.id })}
      resetScroll={false}
      className={className}
    >
      {children}
    </Link>
  ) : (
    <Link to="/classes/$id" params={{ id: seriesId ?? id }} search={{ date: id }} className={className}>
      {children}
    </Link>
  )
}

/** How something looks on a calendar. */
export function lookOf({ endTime, eventTypeId, booking }: CalendarEvent, now: Date) {
  if (new Date(endTime) <= now) {
    return "past"
  }
  if (booking?.status === "pending") {
    return "request"
  }
  return eventTypeId === null ? "class" : "appointment"
}

/** What a look adds to the words for a time. */
export const lookWords = { appointment: "", class: "", past: ", over", request: ", to confirm" }
