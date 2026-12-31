import { PlacePhoto } from "./PlacePhoto"
import type { PlacedRoom } from "./useLocations"

interface DateRoomProps {
  room: PlacedRoom | undefined
  /** Where it is when that's not in a room. */
  location: string | null
}

/** Where a date is, in a row of a table. */
export function DateRoom({ room, location }: DateRoomProps) {
  if (!room) {
    return <span className="muted">{location ?? "No room yet"}</span>
  }
  return (
    <span className="date-room">
      <PlacePhoto photo={room.photo} kind="room" className="event-room-photo" />
      <span>
        <strong>{room.name}</strong> <span className="muted">{room.location.name}</span>
      </span>
    </span>
  )
}
