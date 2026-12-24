import { Link } from "@tanstack/react-router"
import { formatTimes } from "../lib/dates"
import type { PlacedEntry } from "./weekLayout"

interface CalendarEntryLinkProps {
  placed: PlacedEntry
}

const looks = { appointment: "", class: "", past: "Over", request: "To confirm" }

/** One booking or class in the week, which opens it. */
export function CalendarEntryLink({ placed }: CalendarEntryLinkProps) {
  const { entry, start, hours, lane, lanes } = placed
  const { title, about, look, opens } = entry
  const content = (
    <>
      <strong>{title}</strong>
      {/* A short one has room for one line, so the rest is for assistive technology and the list on a phone. */}
      <span className="entry-about" data-hidden={hours < 0.75 || undefined}>
        {about}
      </span>
      <span className="entry-time">
        {formatTimes(entry.start, entry.end)}
        {looks[look] && `, ${looks[look].toLowerCase()}`}
      </span>
    </>
  )
  return (
    <li
      className="week-entry"
      data-look={look}
      style={{ "--start": start, "--length": hours, "--lane": lane, "--lanes": lanes }}
    >
      {"bookingId" in opens ? (
        <Link to="/" search={(previous) => ({ ...previous, booking: opens.bookingId })} resetScroll={false}>
          {content}
        </Link>
      ) : (
        <Link to="/classes/$id" params={{ id: opens.classId }} search={{ date: opens.dateId }}>
          {content}
        </Link>
      )}
    </li>
  )
}
