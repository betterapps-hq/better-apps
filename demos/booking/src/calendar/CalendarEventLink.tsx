import { Link } from "@tanstack/react-router"
import { formatTimes } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { describeSeats } from "../lib/seats"
import type { PlacedEvent } from "./weekLayout"

interface CalendarEventLinkProps {
  placed: PlacedEvent
  /** The first hour the week shows. */
  firstHour: number
  now: Date
  timeZone: string
}

function lookOf({ endTime, eventTypeId, booking }: CalendarEvent, now: Date) {
  if (new Date(endTime) <= now) {
    return "past"
  }
  if (booking?.status === "pending") {
    return "request"
  }
  return eventTypeId === null ? "class" : "appointment"
}

const looks = { appointment: "", class: "", past: ", over", request: ", to confirm" }

/** One booking or class in the week, which opens it. */
export function CalendarEventLink({ placed, firstHour, now, timeZone }: CalendarEventLinkProps) {
  const { event, start, end, lane, lanes } = placed
  const { id, seriesId, title, booking, startTime, endTime } = event
  const look = lookOf(event, now)
  const content = (
    <>
      <strong>{booking?.name ?? title}</strong>
      {/* A short one has room for one line, so the rest is for assistive technology and the list on a phone. */}
      <span data-hidden={end - start < 0.75 || undefined}>{booking ? title : describeSeats(event)}</span>
      <span className="entry-time">
        {formatTimes(startTime, endTime, timeZone)}
        {looks[look]}
      </span>
    </>
  )
  return (
    <li
      className="week-entry"
      data-look={look}
      style={{ "--start": start - firstHour, "--length": end - start, "--lane": lane, "--lanes": lanes }}
    >
      {booking ? (
        <Link to="/" search={(previous) => ({ ...previous, booking: booking.id })} resetScroll={false}>
          {content}
        </Link>
      ) : (
        <Link to="/classes/$id" params={{ id: seriesId ?? id }} search={{ date: id }}>
          {content}
        </Link>
      )}
    </li>
  )
}
