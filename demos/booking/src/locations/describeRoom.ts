// Where something is, in the words that emails and booking pages have for it.
import { groupBy, uniq } from "es-toolkit"
import { formatLongDate, formatShortDate, formatTime } from "../lib/dates.ts"
import { joinNames } from "../lib/words.ts"
import type { RoomAddress } from "../server/locations.ts"
import { roomAt } from "./roomNames.ts"

interface NamedRoom {
  name: string
  location: { name: string; address: string }
}

/** A room with its address, such as "the Hall at The Annex, 4 Mill Lane, London N1 6BD". */
export const describeRoom = (room: NamedRoom) => [roomAt(room), room.location.address].filter(Boolean).join(", ")

interface PlaceChange {
  title: string
  startTime: string | Date
  /** Whoever reads it, reads the time as it is there. */
  timeZone: string
  /** `null` when it isn't in one of the rooms. */
  room: NamedRoom | null
}

const newPlace = (room: NamedRoom | null) => (room ? `in ${describeRoom(room)}` : "somewhere new")

/** What people coming are told when a date gets another place. */
export const describePlaceChange = ({ title, startTime, timeZone, room }: PlaceChange) =>
  `On ${formatLongDate(startTime, timeZone)}, ${title} is ${newPlace(room)}. Same time, ${formatTime(startTime, timeZone)}.`

interface PlaceChanges extends Omit<PlaceChange, "startTime"> {
  /** When they are, or `null` for every date that's left. */
  dates: readonly (string | Date)[] | null
}

/** The same when several dates get it. */
export function describePlaceChanges({ title, timeZone, room, dates }: PlaceChanges): string {
  const days = dates && joinNames(dates.map((startTime) => formatShortDate(startTime, timeZone)))
  return `${days ? `On ${days}` : "From now on"}, ${title} is ${newPlace(room)}. The times stay the same.`
}

interface PlacedDate {
  startTime: string
  location: string | null
  resourceIds: readonly string[]
}

/** The rooms that some dates use, each once. */
export const roomIdsOf = (dates: readonly Pick<PlacedDate, "resourceIds">[]) =>
  uniq(dates.flatMap(({ resourceIds }) => resourceIds))

/**
 * Where someone's dates are, such as "In the Hall at The Annex, 4 Mill Lane, London N1 6BD. Through the teal double
 * doors.", with their days in front of each place when there are several.
 */
export function describePlaces(
  dates: readonly PlacedDate[],
  rooms: Readonly<Record<string, RoomAddress>>,
  timeZone: string
): string | null {
  const places = groupBy(dates, ({ resourceIds: [roomId], location }) => {
    const room = roomId === undefined ? undefined : rooms[roomId]
    return room
      ? [`In ${describeRoom(room)}`, room.location.directions].filter(Boolean).join(". ").replace(/\.?$/, ".")
      : (location ?? "")
  })
  const known = Object.entries(places).filter(([place]) => place)
  return known.length < 2
    ? (known[0]?.[0] ?? null)
    : known
        .map(
          ([place, own]) => `${joinNames(own.map(({ startTime }) => formatShortDate(startTime, timeZone)))}: ${place}`
        )
        .join("\n")
}
