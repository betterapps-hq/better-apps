import { keyBy } from "@buildkitgg/typescript-utils"
import { max, min, parseISO } from "date-fns"
import { inZone, isoDate, midnightOf } from "../lib/dates"
import { useBusyTimes, useEvents, type CalendarEvent } from "../lib/scheduling"
import type { Location } from "../server/locations"
import { takenIn } from "./roomUse"

/** When some rooms are taken or closed in a stretch of time, and what's in them. `null` asks for nothing yet. */
export function useBusyRooms(rooms: readonly { id: string }[], time: { from: Date; to: Date } | null) {
  return useBusyTimes(time && rooms.length ? { resourceIds: rooms.map(({ id }) => id), ...time } : null)
}

/** Gives the day to show, such as `2027-01-12`, in the time zone of a building. */
type DayIn = (timeZone: string) => string

/** A day at some buildings, from its first midnight at any of them to its last. */
function dayAt(locations: readonly Location[], dayIn: DayIn) {
  const midnights = (later: number) =>
    locations.map(({ schedule: { timeZone } }) => midnightOf(parseISO(dayIn(timeZone)), timeZone, later))
  return locations.some(({ rooms }) => rooms.length) ? { from: min(midnights(0)), to: max(midnights(1)) } : null
}

const roomsOf = (locations: readonly Location[]) => locations.flatMap(({ rooms }) => rooms)

const today =
  (now: Date): DayIn =>
  (timeZone) =>
    isoDate(inZone(now, timeZone))

/** When some buildings' rooms are taken or closed today. */
export const useBusyToday = (locations: readonly Location[], now: Date) =>
  useBusyRooms(roomsOf(locations), dayAt(locations, today(now)))

/** Something that's in a room. */
export interface InRoom {
  startTime: string
  endTime: string
  /** `null` when it keeps where it is from whoever looks. */
  event: CalendarEvent | null
}

/** What some buildings' rooms have on a day, with everything that the calendar knows about each event. */
export function useRoomsOn(locations: readonly Location[], dayIn: DayIn) {
  const time = dayAt(locations, dayIn)
  const busy = useBusyRooms(roomsOf(locations), time)
  const calendar = useEvents(time && { ...time, limit: 100 })
  const events = keyBy(calendar.events, ({ id }) => id)
  return {
    busyTimes: busy.busyTimes,
    /** What's in a room, the soonest first. */
    usesOf: (roomId: string): InRoom[] =>
      takenIn({ id: roomId }, busy.busyTimes).flatMap(({ startTime, endTime, eventId }) => {
        const event = eventId === null ? null : events[eventId]
        // The calendar can still be on its way.
        return event === undefined ? [] : { startTime, endTime, event }
      }),
    isReady: busy.state === "ready" && calendar.state === "ready",
    hasFailed: busy.state === "error" || calendar.state === "error",
    loading: [busy, calendar]
  }
}

/** What they have today. */
export const useRoomsToday = (locations: readonly Location[], now: Date) => useRoomsOn(locations, today(now))
