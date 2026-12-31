import type { Location, Room } from "../server/locations"
import { useViewer } from "../session/useViewer"

export interface PlacedRoom extends Room {
  /** The building it's in. */
  location: Location
}

/** The organization's buildings and rooms, on the pages for hosts. */
export function useLocations() {
  const { locations } = useViewer()
  const rooms: PlacedRoom[] = locations.flatMap((location) => location.rooms.map((room) => ({ ...room, location })))
  return {
    locations,
    rooms,
    /** The room that a class or a lesson has, if it has one. */
    roomOf: ({ resourceIds }: { resourceIds: readonly string[] }) => rooms.find(({ id }) => resourceIds.includes(id))
  }
}
