import { addDays, max, min, parseISO } from "date-fns"
import { inZone, isoDate, momentAt } from "../lib/dates"
import type { Location } from "../server/locations"
import { useRoomEvents } from "./useRoomEvents"

/** What some buildings' rooms have on a day such as `2027-01-12`, from its first midnight at any of them to its last. */
export function useEventsOn(locations: readonly Location[], dayIn: (timeZone: string) => string) {
  const midnights = locations.map(({ schedule: { timeZone } }) =>
    momentAt(parseISO(dayIn(timeZone)), "00:00", timeZone)
  )
  return useRoomEvents(
    locations.flatMap(({ rooms }) => rooms),
    midnights.length ? { from: min(midnights), to: max(midnights.map((day) => addDays(day, 1))) } : null
  )
}

/** What they have today. */
export const useTodaysEvents = (locations: readonly Location[], now: Date) =>
  useEventsOn(locations, (timeZone) => isoDate(inZone(now, timeZone)))
