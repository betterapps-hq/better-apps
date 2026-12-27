import { useEvents } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"

/** The most that one call can ask about. With more rooms than that, it has everything that's on then. */
const roomsPerCall = 100

/** Everything that some rooms have in a stretch of time, the soonest first. `isReady` once all of it is there. */
export function useRoomEvents(rooms: readonly { id: string }[], time: { from: Date; to: Date } | null) {
  const ids = rooms.map(({ id }) => id)
  const events = useEveryPage(
    useEvents(
      time && ids.length
        ? {
            from: new Date(time.from.getTime()).toISOString(),
            to: new Date(time.to.getTime()).toISOString(),
            resourceId: ids.length > roomsPerCall ? undefined : ids,
            limit: 100
          }
        : null
    )
  )
  return { ...events, isReady: events.state === "ready" && !events.hasMore }
}
