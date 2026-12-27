import { addDays, startOfDay } from "date-fns"
import { inZone } from "../lib/dates"
import type { Stretch } from "../locations/roomUse"
import { useLocations } from "../locations/useLocations"
import { useRoomEvents } from "../locations/useRoomEvents"
import type { ClassValues } from "./classForm"
import { planRooms } from "./roomPlan"

interface PlanOptions {
  timeZone: string
  /** The class that's changing. Its own dates aren't in its way. */
  seriesId?: string
}

/** Puts a class in the room that's picked, and keeps up with what else those rooms have. */
export function useRoomPlan(
  dates: readonly Stretch[],
  { room, capacity }: Pick<ClassValues, "room" | "capacity">,
  { timeZone, seriesId }: PlanOptions
) {
  const { rooms } = useLocations()
  // Whole days, so another time of day doesn't ask again.
  const midnight = (day: Date, days: number) => addDays(startOfDay(inZone(day, timeZone)), days)
  const [first, last] = [dates[0], dates.at(-1)]
  const inRooms = useRoomEvents(
    rooms,
    first && last ? { from: midnight(first.start, 0), to: midnight(last.end, 1) } : null
  )
  const events = inRooms.events.filter((event) => !seriesId || event.seriesId !== seriesId)
  return {
    ...planRooms({ dates, choice: room, rooms, seats: Number(capacity), events }),
    /** Whether it's known what the rooms have. */
    isReady: inRooms.isReady,
    loading: inRooms
  }
}
