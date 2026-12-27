import { inZone, midnightOf } from "../lib/dates"
import { useLocations } from "../locations/useLocations"
import { useBusyRooms } from "../locations/useRoomsOn"
import type { ClassValues } from "./classForm"
import { planRooms, type ClassDate } from "./roomPlan"

interface PlanOptions {
  timeZone: string
  /** The dates that a class has already, which aren't in its way. */
  own?: readonly { id: string }[]
}

/** Puts a class in the room that's picked, and keeps up with what else those rooms have. */
export function useRoomPlan(
  dates: readonly ClassDate[],
  { room, capacity }: Pick<ClassValues, "room" | "capacity">,
  { timeZone, own = [] }: PlanOptions
) {
  const { rooms } = useLocations()
  // Whole days, so another time of day doesn't ask again.
  const midnight = (moment: Date, later: number) => midnightOf(inZone(moment, timeZone), timeZone, later)
  const [first, last] = [dates[0], dates.at(-1)]
  const inRooms = useBusyRooms(
    rooms,
    first && last ? { from: midnight(first.start, 0), to: midnight(last.end, 1) } : null
  )
  const ownIds = new Set<string | null>(own.map(({ id }) => id))
  const busyTimes = inRooms.busyTimes.filter(({ eventId }) => !ownIds.has(eventId))
  return {
    ...planRooms({ dates, choice: room, rooms, seats: Number(capacity), busyTimes }),
    /** Whether it's known what the rooms have. */
    isReady: inRooms.state === "ready",
    loading: inRooms
  }
}
