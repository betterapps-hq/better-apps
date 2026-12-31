import { Button } from "@buildkitgg/shadcn"
import { PlusIcon } from "lucide-react"
import { useState } from "react"
import type { Location } from "../server/locations"
import { RoomDialog } from "./RoomDialog"

/** Adds a room to a building. */
export function AddRoomButton({ location }: { location: Pick<Location, "id" | "name"> }) {
  const [isOpen, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <PlusIcon />
        Add room
      </Button>
      {isOpen && <RoomDialog location={location} room={null} onClose={() => setOpen(false)} />}
    </>
  )
}
