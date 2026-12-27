import { max, min, parseISO } from "date-fns"
import { inZone, isoDate, midnightOf } from "../lib/dates"
import type { Location } from "../server/locations"
import { useRoomEvents } from "./useRoomEvents"

/** What some buildings' rooms have on a day such as `2027-01-12`, from its first midnight at any of them to its last. */
export function useEventsOn(locations: readonly Location[], dayIn: (timeZone: string) => string) {
  const midnights = (later: number) =>
    locations.map(({ schedule: { timeZone } }) => midnightOf(parseISO(dayIn(timeZone)), timeZone, later))
  return useRoomEvents(
    locations.flatMap(({ rooms }) => rooms),
    locations.length ? { from: min(midnights(0)), to: max(midnights(1)) } : null
  )
}

/** What they have today. */
export const useTodaysEvents = (locations: readonly Location[], now: Date) =>
  useEventsOn(locations, (timeZone) => isoDate(inZone(now, timeZone)))
