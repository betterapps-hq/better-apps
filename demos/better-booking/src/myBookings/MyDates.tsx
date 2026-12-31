import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { StatusBadge } from "../components/StatusBadge"
import { formatDateOf, formatTimes } from "../lib/dates"
import type { BookingEvent } from "../lib/scheduling"
import { PlacePhoto } from "../locations/PlacePhoto"
import { photoOf, type SiteRoom } from "../site/useSitePlaces"
import { myStatus } from "./myStatus"

interface MyDatesProps {
  events: readonly BookingEvent[]
  /** The one that's open beside the list. */
  pickedId: string
  roomOf: (event: BookingEvent) => SiteRoom | undefined
  /** The room that most of them are in. */
  usualId: string | undefined
  now: Date
  timeZone: string
}

/** How many dates show at first. */
const some = 8

/** A guest's dates, each of which opens beside the list. The ones that are over fold away. */
export function MyDates({ events, pickedId, roomOf, usualId, now, timeZone }: MyDatesProps) {
  const [isShowingAll, setShowingAll] = useState(false)
  const ahead = events.filter(({ endTime }) => new Date(endTime) > now)
  const first = (ahead.length ? ahead : events).slice(0, some)
  const shown = isShowingAll ? events : first
  const usual = (ahead[0] ?? events[0])!.startTime
  return (
    <section className="stack gap-3" aria-labelledby="my-dates">
      <h2 id="my-dates">Your dates</h2>
      <ul className="my-dates lined" aria-labelledby="my-dates">
        {shown.map((event) => {
          const { id, startTime, endTime } = event
          const { label, tone } = myStatus(event, now)
          const room = roomOf(event)
          const isBooked = label === "Booked"
          return (
            <li key={id} data-over={new Date(endTime) <= now || undefined}>
              {room && <PlacePhoto photo={photoOf(room)} kind="room" />}
              <div className="grow">
                <Link
                  to="."
                  search={(previous) => ({ ...previous, date: id })}
                  hash={(previous) => previous ?? ""}
                  replace
                  className="row-link"
                  aria-current={id === pickedId ? "true" : undefined}
                >
                  {formatDateOf(startTime, usual, now, timeZone)}
                </Link>
                <p className="muted">
                  {room ? `${room.name}, ${room.location.name}` : formatTimes(startTime, endTime, timeZone)}
                </p>
              </div>
              {isBooked && room && usualId && room.id !== usualId && <StatusBadge tone="brand">Other room</StatusBadge>}
              {isBooked ? (
                <span className="visually-hidden">Booked</span>
              ) : (
                <StatusBadge tone={tone}>{label}</StatusBadge>
              )}
            </li>
          )
        })}
      </ul>
      {shown.length < events.length && (
        <div className="row">
          <p className="muted grow">
            {shown.length} of {events.length} dates
          </p>
          <Button variant="ghost" size="sm" onClick={() => setShowingAll(true)}>
            Show all
          </Button>
        </div>
      )}
    </section>
  )
}
