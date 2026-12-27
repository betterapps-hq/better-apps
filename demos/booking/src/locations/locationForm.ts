import type { WeeklyHours } from "@better-apps/scheduling"
import type { TimeRange } from "../availability/moreHours"
import type { PhotoValue } from "./photos"

/** One of a new location's rooms. A form's fields have text, so numbers are text here too. */
export interface RoomValues {
  /** Tells it apart while its name can still be anything. */
  key: string
  name: string
  people: string
  photo: PhotoValue
}

/** What the form for a new location holds. */
export interface LocationValues {
  name: string
  address: string
  directions: string
  photo: PhotoValue
  hours: WeeklyHours
  rooms: RoomValues[]
}

const usual: TimeRange = ["09:00", "18:00"]

export const newRoom = (): RoomValues => ({ key: crypto.randomUUID(), name: "", people: "10", photo: null })

/** What a new location starts from: open on weekdays, with a room to name. */
export const newLocation = (): LocationValues => ({
  name: "",
  address: "",
  directions: "",
  photo: null,
  hours: { MO: [usual], TU: [usual], WE: [usual], TH: [usual], FR: [usual] },
  rooms: [newRoom()]
})
