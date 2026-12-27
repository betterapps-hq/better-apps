// Lays out a day of the rooms, building by building, on hours that they all share.
import { hoursOn } from "@better-apps/scheduling/client"
import type { TimeRange } from "../availability/moreHours"
import type { CalendarEvent } from "../lib/scheduling"
import type { Location, Room } from "../server/locations"
import { minutesOf } from "../times/clock"
import { placeEvents, type DayPart, type Placed } from "./weekLayout"

export interface PlaceOnDay {
  location: Location
  open: readonly TimeRange[]
  /** Why its hours are different that day. */
  note: string | null
  /** The parts of the shown hours that it's closed for. */
  closed: DayPart[]
  rooms: { room: Room; placed: Placed<CalendarEvent>[] }[]
}

export interface RoomsDay {
  /** The first hour that shows, and the one after the last. */
  first: number
  last: number
  places: PlaceOnDay[]
}

const partOf = ([from, to]: TimeRange): DayPart => ({ start: minutesOf(from) / 60, end: minutesOf(to) / 60 })

/** What's left of a day around the parts that are open. */
function closedParts(open: readonly DayPart[], first: number, last: number): DayPart[] {
  const starts = [first, ...open.map(({ end }) => end)]
  const ends = [...open.map(({ start }) => start), last]
  return starts.flatMap((start, index) => (start < ends[index]! ? [{ start, end: ends[index]! }] : []))
}

/** Each building's rooms on a day such as `2027-01-12`, with what's in them then, by the room's id and the soonest first. */
export function layOutRooms(
  locations: readonly Location[],
  eventsIn: (roomId: string) => readonly CalendarEvent[],
  date: string
): RoomsDay {
  const days = locations.map((location) => {
    const { schedule } = location
    const { hours, note } = hoursOn(schedule, date)
    return {
      location,
      open: hours.toSorted(),
      note,
      rooms: location.rooms.map((room) => ({
        room,
        placed: placeEvents(eventsIn(room.id), date, schedule.timeZone)
      }))
    }
  })
  const parts = days.flatMap(({ open, rooms }) => [...open.map(partOf), ...rooms.flatMap(({ placed }) => placed)])
  const first = parts.length ? Math.floor(Math.min(...parts.map(({ start }) => start))) : 9
  const last = parts.length ? Math.ceil(Math.max(...parts.map(({ end }) => end))) : 17
  return {
    first,
    last,
    places: days.map((day) => ({ ...day, closed: closedParts(day.open.map(partOf), first, last) }))
  }
}
