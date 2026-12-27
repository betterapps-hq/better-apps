import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { CalendarClockIcon, CalendarDaysIcon, CalendarOffIcon, EllipsisIcon, MapIcon } from "lucide-react"
import type { BusyTime } from "../lib/scheduling"
import type { Location } from "../server/locations"
import { mapsAddress } from "./mapsAddress"
import { OpenBadge } from "./OpenBadge"
import { changesAhead, describeChange, describeWeek } from "./openingHours"
import { PlacePhoto } from "./PlacePhoto"
import { RoomBar } from "./RoomBar"
import { placeDay } from "./roomDay"

interface LocationCardProps {
  location: Location
  /** When its rooms are taken or closed today, or `null` until that's there. */
  busyTimes: readonly BusyTime[] | null
  now: Date
}

/** A building with when it's open, and what its rooms have today. */
export function LocationCard({ location, busyTimes, now }: LocationCardProps) {
  const { id, name, address, photo, schedule, rooms } = location
  const [change] = changesAhead(schedule, now)
  const day = busyTimes && placeDay(location, busyTimes, now)
  return (
    <li className="location-card">
      <PlacePhoto photo={photo} kind="location" className="location-photo" />
      <OpenBadge hours={schedule} now={now} />
      <div className="location-body">
        <div className="row location-title">
          <div className="grow">
            <h2>
              <Link to="/locations/$id" params={{ id }} className="row-link">
                {name}
              </Link>
            </h2>
            {address && <p className="muted">{address}</p>}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${name}`} />}>
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem render={<Link to="/" search={{ view: "rooms", location: id }} />}>
                <CalendarDaysIcon />
                See its calendar
              </DropdownMenuItem>
              {address && (
                <DropdownMenuItem
                  render={<a href={mapsAddress(address)} target="_blank" rel="noreferrer" aria-label="Open in Maps" />}
                >
                  <MapIcon />
                  Open in Maps
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <ul className="location-hours">
          <li>
            <CalendarClockIcon aria-hidden="true" />
            {describeWeek(schedule)}
          </li>
          {change && (
            <li>
              <CalendarOffIcon aria-hidden="true" />
              {describeChange(schedule, change)}
            </li>
          )}
        </ul>
        {rooms.length > 0 && (
          <ul className="lined location-rooms" aria-label={`Rooms at ${name}`}>
            {rooms.map((room, index) => {
              const today = day?.rooms[index]
              return (
                <li key={room.id}>
                  <PlacePhoto photo={room.photo} kind="room" className="room-thumbnail" />
                  <div className="location-room">
                    <strong>{room.name}</strong>
                    <p className="muted">Fits {room.people}</p>
                  </div>
                  {day && today && (
                    <div className="grow room-today">
                      <RoomBar taken={today.taken} first={day.first} last={day.last} time={day.time} />
                      <p>
                        <span data-free={today.isFree || undefined}>{today.now}</span>
                        <span className="muted">{today.next}</span>
                      </p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </li>
  )
}
