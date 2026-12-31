import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { Link, useRouter } from "@tanstack/react-router"
import { CalendarDaysIcon, EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import type { Location, Room } from "../server/locations"
import { RoomDialog } from "./RoomDialog"
import { useRemoval } from "./useRemoval"

interface RoomMenuProps {
  location: Pick<Location, "id" | "name">
  room: Room
}

/** What someone who runs the studio can do with a room. */
export function RoomMenu({ location, room }: RoomMenuProps) {
  const { id, name } = room
  const router = useRouter()
  const [isEditing, setEditing] = useState(false)
  const removal = useRemoval({
    name,
    locationId: location.id,
    roomId: id,
    description: "What was in it before stays on the calendar, without a room.",
    inUse: "Give these another room first, and then you can remove it.",
    remove: async ({ locations }) => locations.removeRoom({ roomId: id }),
    onRemoved: async () => router.invalidate()
  })
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${name}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem render={<Link to="/" search={{ view: "rooms", location: location.id }} />}>
            <CalendarDaysIcon />
            See its calendar
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setEditing(true)}>
            <PencilIcon />
            Edit room
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => void removal.start()}>
            <Trash2Icon />
            Remove room
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isEditing && <RoomDialog location={location} room={room} onClose={() => setEditing(false)} />}
      {removal.dialog}
    </>
  )
}
