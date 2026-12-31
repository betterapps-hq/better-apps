import { formatTimes } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { describeSeats } from "../lib/seats"
import { EventLink, lookOf, lookWords } from "./EventLink"
import type { Placed } from "./weekLayout"

interface CalendarEventLinkProps {
  placed: Placed<CalendarEvent>
  /** The first hour the week shows. */
  firstHour: number
  now: Date
  timeZone: string
}

/** One booking or class in the week, which opens it. */
export function CalendarEventLink({ placed, firstHour, now, timeZone }: CalendarEventLinkProps) {
  const { event, start, end, lane, lanes } = placed
  const { title, booking, startTime, endTime } = event
  const look = lookOf(event, now)
  return (
    <li
      className="week-entry"
      data-look={look}
      style={{ "--start": start - firstHour, "--length": end - start, "--lane": lane, "--lanes": lanes }}
    >
      <EventLink event={event}>
        <strong>{booking?.name ?? title}</strong>
        {/* A short one has room for one line, so the rest is for assistive technology and the list on a phone. */}
        <span data-hidden={end - start < 0.75 || undefined}>{booking ? title : describeSeats(event)}</span>
        <span className="entry-time">
          {formatTimes(startTime, endTime, timeZone)}
          {lookWords[look]}
        </span>
      </EventLink>
    </li>
  )
}
