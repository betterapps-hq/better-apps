// Buildings, rooms and what's in them, for tests of how the app reads those.
import type { CalendarEvent } from "../src/lib/scheduling"
import type { PlacedRoom } from "../src/locations/useLocations"
import type { Location } from "../src/server/locations"

type Hours = Location["schedule"]["hours"]
type Overrides = Location["schedule"]["overrides"]

const day: [string, string][] = [["09:00", "19:00"]]
export const weekdayHours: Hours = { MO: day, TU: day, WE: day, TH: day, FR: day }

interface BuildingSettings {
  hours?: Hours
  overrides?: Overrides
  timeZone?: string
  /** How many people fit in each room, by its name. */
  rooms?: Record<string, number>
}

/** A building in London that's open on weekdays from nine to seven. Its name and its rooms' names are their ids. */
export function buildingCalled(
  name: string,
  { hours = weekdayHours, overrides = [], timeZone = "Europe/London", rooms = {} }: BuildingSettings = {}
): Location & { placed: PlacedRoom[] } {
  const location = {
    id: name,
    name,
    address: "18 Hollis Street, London N1 4QT",
    directions: "",
    photo: null,
    schedule: { timeZone, hours, overrides } as Location["schedule"],
    rooms: Object.entries(rooms).map(([room, people]) => ({ id: room, name: room, people, photo: null }))
  }
  return { ...location, placed: location.rooms.map((room) => ({ ...room, location })) }
}

/** Something in a room, between two times in winter in London, such as `2027-01-12T18:00`. */
export const eventIn = (roomId: string, title: string, from: string, to: string) =>
  ({
    id: `${title}, ${from}`,
    title,
    resourceIds: [roomId],
    startTime: `${from}:00.000Z`,
    endTime: `${to}:00.000Z`
  }) as unknown as CalendarEvent

/** A stretch of time, the same way. */
export const stretch = (from: string, to: string) => ({
  start: new Date(`${from}:00Z`),
  end: new Date(`${to}:00Z`)
})
