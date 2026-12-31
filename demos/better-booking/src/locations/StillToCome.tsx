import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ArrowRightIcon } from "lucide-react"
import { EventLink } from "../calendar/EventLink"
import { PersonAvatar } from "../components/PersonAvatar"
import { StatusBadge } from "../components/StatusBadge"
import { formatTimes } from "../lib/dates"
import { describeSeats } from "../lib/seats"
import type { Location, Room } from "../server/locations"
import { PlacePhoto } from "./PlacePhoto"
import type { InRoom } from "./useRoomsOn"

interface StillToComeProps {
  location: Location
  /** What its rooms have today that isn't over, the soonest first. */
  ahead: readonly { room: Room; use: InRoom }[]
}

/** What a building's rooms still have today. */
export function StillToCome({ location: { id, schedule }, ahead }: StillToComeProps) {
  return (
    <section className="stack gap-4">
      <div className="row">
        <h2 className="grow section-heading">Still to come today</h2>
        <Button variant="ghost" nativeButton={false} render={<Link to="/" search={{ view: "rooms", location: id }} />}>
          See the whole day
          <ArrowRightIcon />
        </Button>
      </div>
      {ahead.length ? (
        <ul className="lined still-to-come">
          {ahead.map(({ room, use: { startTime, endTime, event } }) => {
            const host = event?.hosts[0]
            return (
              <li key={`${room.id} ${startTime}`}>
                <span className="event-times">{formatTimes(startTime, endTime, schedule.timeZone)}</span>
                <PlacePhoto photo={room.photo} kind="room" className="event-room-photo" />
                <span className="event-room muted">{room.name}</span>
                {event ? (
                  <span className="event-what">
                    <EventLink event={event} className="row-link">
                      {event.booking?.name ?? event.title}
                    </EventLink>
                    <span className="muted">{event.booking ? event.title : describeSeats(event)}</span>
                  </span>
                ) : (
                  <span className="event-what">Taken</span>
                )}
                {event?.booking?.status === "pending" && <StatusBadge tone="warning">To confirm</StatusBadge>}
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
