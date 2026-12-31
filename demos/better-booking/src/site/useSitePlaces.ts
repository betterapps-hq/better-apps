import { getRouteApi } from "@tanstack/react-router"
import type { SiteLocation } from "./site.functions"

const site = getRouteApi("/book/$org")

export interface SiteRoom extends Pick<SiteLocation["rooms"][number], "id" | "name" | "photo"> {
  /** The building it's in. */
  location: SiteLocation
}

/** The organization's buildings and rooms, on its booking pages. */
export function useSitePlaces() {
  const { locations } = site.useLoaderData()
  const rooms: SiteRoom[] = locations.flatMap((location) => location.rooms.map((room) => ({ ...room, location })))
  return {
    locations,
    /** The room that something is in. Scheduling only names it for people who can know. */
    roomOf: ({ resourceIds }: { resourceIds: readonly string[] }) => rooms.find(({ id }) => resourceIds.includes(id))
  }
}

/** What a room looks like, or else its building. */
export const photoOf = (room: SiteRoom) => room.photo ?? room.location.photo
