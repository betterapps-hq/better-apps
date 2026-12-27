import { addDays, max, min, startOfDay } from "date-fns"
import { inZone } from "../lib/dates"
import { useEvents } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"
import type { Location } from "../server/locations"

/** What's on today, from the first midnight at any of these buildings to the last one. */
export function useTodaysEvents(locations: readonly Location[], now: Date) {
  const midnights = locations
    .filter(({ rooms }) => rooms.length)
    .map(({ schedule }) => startOfDay(inZone(now, schedule.timeZone)))
  return useEveryPage(
    useEvents(
      midnights.length
        ? {
            from: new Date(min(midnights).getTime()).toISOString(),
            to: new Date(max(midnights.map((day) => addDays(day, 1))).getTime()).toISOString(),
            limit: 100
          }
        : null
    )
  )
}
