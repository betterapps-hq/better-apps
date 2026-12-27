import { useEvents } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"
import { roomFilter } from "./roomFilter"

/**
 * Everything that some rooms have in a stretch of time, the soonest first. `isReady` once all of it is there. With more
 * rooms than one call can name, it has what's in the others too.
 */
export function useRoomEvents(rooms: readonly { id: string }[], time: { from: Date; to: Date } | null) {
  const ids = rooms.map(({ id }) => id)
  const events = useEveryPage(
    useEvents(
      time && ids.length
        ? {
            from: time.from.toISOString(),
            to: time.to.toISOString(),
            resourceId: roomFilter(ids),
            limit: 100
          }
        : null
    )
  )
  return { ...events, isReady: events.state === "ready" && !events.hasMore }
}
