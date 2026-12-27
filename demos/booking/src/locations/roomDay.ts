import { format } from "date-fns"
// What a building's rooms have today, for its page and the list of locations.
import { placeEvents, type PlacedEvent } from "../calendar/weekLayout"
import { inZone, isoDate } from "../lib/dates"
import type { CalendarEvent } from "../lib/scheduling"
import { formatShortClock, minutesOf, timeAt } from "../times/clock"
import { hoursOn, type OpeningHours } from "./openingHours"

export interface RoomDay {
  uses: PlacedEvent[]
  isFree: boolean
  /** What it's like now, such as "Free until 3 PM" or "Guitar lesson until 3:15 PM". */
  now: string
  /** What comes after that, such as "1 more today". */
  next: string
}

/** Hours after midnight as a time, such as "3:15 PM". */
const formatHour = (hour: number) => formatShortClock(timeAt(Math.round(hour * 60)))

const hourAt = (time: string) => minutesOf(time) / 60

function describe(
  uses: readonly PlacedEvent[],
  open: ReturnType<typeof hoursOn>,
  time: number,
  timeZone: string
): Omit<RoomDay, "uses"> {
  const ahead = uses.filter(({ start }) => start > time)
  const more = ahead.length ? `${ahead.length} more today` : null
  const current = uses.find(({ start, end }) => start <= time && time < end)
  if (current) {
    const { title, endTime } = current.event
    const end = formatShortClock(format(inZone(endTime, timeZone), "HH:mm"))
    return { isFree: false, now: `${title} until ${end}`, next: more ?? "Free after that" }
  }
  const hours = open.find(([, to]) => hourAt(to) > time)
  if (!hours) {
    return { isFree: false, now: open.length ? "Closed now" : "Closed today", next: more ?? "" }
  }
  const [from, to] = [hourAt(hours[0]), hourAt(hours[1])]
  if (from > time) {
    return { isFree: false, now: `Opens at ${formatHour(from)}`, next: `${ahead.length || "Nothing"} today` }
  }
  return {
    isFree: true,
    now: `Free until ${formatHour(Math.min(to, ahead[0]?.start ?? to))}`,
    next: more ?? "Nothing more today"
  }
}

/** A building's day, in hours after midnight there. */
export interface PlaceDay {
  /**
   * When its bars start and end: its opening hours, and longer where something is outside them. Both 0 on a day it's
   * closed with nothing on.
   */
  first: number
  last: number
  time: number
  /** The same order as its rooms. */
  rooms: RoomDay[]
}

/** How a building's rooms are used today. The events are the soonest first, and can have other days and rooms too. */
export function placeDay(
  { schedule, rooms }: { schedule: OpeningHours; rooms: readonly { id: string }[] },
  events: readonly CalendarEvent[],
  now: Date
): PlaceDay {
  const { timeZone } = schedule
  const local = inZone(now, timeZone)
  const today = isoDate(local)
  const time = local.getHours() + local.getMinutes() / 60
  const open = hoursOn(schedule, today)
  const days = rooms.map(({ id }) => {
    const uses = placeEvents(
      events.filter(({ resourceIds }) => resourceIds.includes(id)),
      today,
      timeZone
    )
    return { uses, ...describe(uses, open, time, timeZone) }
  })
  const all = days.flatMap(({ uses }) => uses)
  const starts = [...open.map(([from]) => hourAt(from)), ...all.map(({ start }) => start)]
  const ends = [...open.map(([, to]) => hourAt(to)), ...all.map(({ end }) => end)]
  return {
    first: starts.length ? Math.min(...starts) : 0,
    last: ends.length ? Math.max(...ends) : 0,
    time,
    rooms: days
  }
}
