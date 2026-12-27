import { addDays, max, min, startOfDay } from "date-fns"
import { inZone } from "../lib/dates"
import type { Location } from "../server/locations"
import { useRoomEvents } from "./useRoomEvents"

/** What some buildings' rooms have today, from the first midnight at any of them to the last one. */
export function useTodaysEvents(locations: readonly Location[], now: Date) {
  const midnights = locations.map(({ schedule }) => startOfDay(inZone(now, schedule.timeZone)))
  return useRoomEvents(
    locations.flatMap(({ rooms }) => rooms),
    midnights.length ? { from: min(midnights), to: max(midnights.map((day) => addDays(day, 1))) } : null
  )
}
