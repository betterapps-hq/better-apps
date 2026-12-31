import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import type { Room } from "../server/locations"
import { PlacePhoto } from "./PlacePhoto"
import type { RoomDay } from "./roomDay"

interface RoomCardProps {
  locationId: string
  room: Room
  /** What it has today, once that's there. */
  today: RoomDay | undefined
  /** The classes and lessons that are held in it. */
  uses: readonly string[]
  /** What there is to do with it. */
  menu?: ReactNode
}

/** A room with its photo, whether it's free, and what it's for. Its name opens the calendar with its building's rooms. */
export function RoomCard({ locationId, room, today, uses, menu }: RoomCardProps) {
  const { name, people, photo } = room
  return (
    <li className="room-card">
      <PlacePhoto photo={photo} kind="room" />
      <div className="stack gap-1">
        <div className="row">
          <h3 className="grow">
            <Link to="/" search={{ view: "rooms", location: locationId }} className="row-link">
              {name}
            </Link>
          </h3>
          {menu}
        </div>
        <p className="room-now" data-free={today?.isFree || undefined}>
          Fits {people}.{today && ` ${today.now}`}
        </p>
        {uses.length > 0 && <p className="muted">{uses.join(", ")}</p>}
      </div>
    </li>
  )
}
