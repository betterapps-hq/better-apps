import { getRouteApi } from "@tanstack/react-router"
import { hasPlace } from "./hasPlace"
import type { SiteLocation } from "./site.functions"

const site = getRouteApi("/book/$org")

export interface SiteRoom extends Pick<SiteLocation["rooms"][number], "id" | "name" | "photo"> {
  /** The building it's in. */
  location: SiteLocation
}

interface Placed {
  resourceIds: readonly string[]
  isLocationPublic: boolean
  /** Where a booking stands, for one of its dates. */
  status?: string
}

/** The organization's buildings and rooms, on its booking pages. */
export function useSitePlaces() {
  const { locations } = site.useLoaderData()
  const rooms: SiteRoom[] = locations.flatMap((location) => location.rooms.map((room) => ({ ...room, location })))
  return {
    locations,
    /** The room that something is in, for whoever can know: everyone, or only the people with a place. */
    roomOf: ({ resourceIds, isLocationPublic, status }: Placed) =>
      isLocationPublic || hasPlace(status) ? rooms.find(({ id }) => resourceIds.includes(id)) : undefined
  }
}

/** What a room looks like, or else its building. */
export const photoOf = (room: SiteRoom) => room.photo ?? room.location.photo
