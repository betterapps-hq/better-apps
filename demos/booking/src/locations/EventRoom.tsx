import { Button } from "@buildkitgg/shadcn"
import { DoorOpenIcon } from "lucide-react"
import { useState } from "react"
import type { ComponentProps } from "react"
import { ChangeRoomDialog } from "./ChangeRoomDialog"
import { streetOf } from "./mapsAddress"
import { PlacePhoto } from "./PlacePhoto"
import { useLocations } from "./useLocations"

interface EventRoomProps extends Omit<ComponentProps<typeof ChangeRoomDialog>, "event" | "onClose"> {
  event: ComponentProps<typeof ChangeRoomDialog>["event"] & { location: string | null }
  canChange: boolean
}

/** The room that a date of a class or a lesson is in, with its photo, and the way to change it. */
export function EventRoom({ event, canChange, ...people }: EventRoomProps) {
  const { rooms, roomOf } = useLocations()
  const [isChanging, setChanging] = useState(false)
  const room = roomOf(event)
  if (!room && !event.location && (!canChange || !rooms.length)) {
    return null
  }
  return (
    <div className="placed-in">
      {room && <PlacePhoto photo={room.photo} kind="room" />}
      <div className="placed-in-words">
        <div>
          <strong>{room?.name ?? event.location ?? "No room yet"}</strong>
          {room && (
            <p className="muted">
              {streetOf(room.location.address) || room.location.name}, fits {room.people}
            </p>
          )}
        </div>
        {canChange && rooms.length > 0 && (
          <Button variant="outline" onClick={() => setChanging(true)}>
            <DoorOpenIcon />
            {room ? "Change room" : "Pick a room"}
          </Button>
        )}
      </div>
      {isChanging && <ChangeRoomDialog event={event} {...people} onClose={() => setChanging(false)} />}
    </div>
  )
}
