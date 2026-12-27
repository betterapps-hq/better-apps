import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ArrowRightIcon } from "lucide-react"
import { PersonAvatar } from "../components/PersonAvatar"
import { StatusBadge } from "../components/StatusBadge"
import { formatTimes } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { describeSeats } from "../lib/seats"
import type { Location } from "../server/locations"
import { PlacePhoto } from "./PlacePhoto"

interface StillToComeProps {
  location: Location
  /** What its rooms have today that isn't over, the soonest first. */
  events: readonly CalendarEvent[]
}

/** The link that opens a lesson over the calendar, or a class on its date. */
function EventLink({ event: { id, seriesId, title, booking } }: { event: CalendarEvent }) {
  return booking ? (
    <Link to="/" search={{ booking: booking.id }} className="row-link">
      {booking.name}
    </Link>
  ) : (
    <Link to="/classes/$id" params={{ id: seriesId ?? id }} search={{ date: id }} className="row-link">
      {title}
    </Link>
  )
}

/** What a building's rooms still have today. */
export function StillToCome({ location: { id, rooms, schedule }, events }: StillToComeProps) {
  return (
    <section className="stack gap-4">
      <div className="row">
        <h2 className="grow section-heading">Still to come today</h2>
        <Button variant="ghost" nativeButton={false} render={<Link to="/" search={{ view: "rooms", location: id }} />}>
          See the whole day
          <ArrowRightIcon />
        </Button>
      </div>
      {events.length ? (
        <ul className="lined still-to-come">
          {events.map((event) => {
            const room = rooms.find((each) => event.resourceIds.includes(each.id))!
            const [host] = event.hosts
            return (
              <li key={event.id}>
                <span className="event-times">{formatTimes(event.startTime, event.endTime, schedule.timeZone)}</span>
                <PlacePhoto photo={room.photo} kind="room" className="event-room-photo" />
                <span className="event-room muted">{room.name}</span>
                <span className="event-what">
                  <EventLink event={event} />
                  <span className="muted">{event.booking ? event.title : describeSeats(event)}</span>
                </span>
                {event.booking?.status === "pending" && <StatusBadge tone="warning">To confirm</StatusBadge>}
                {host && <PersonAvatar name={host.name ?? "?"} size={28} />}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="still-to-come table-note">Nothing more today.</p>
      )}
    </section>
  )
}
