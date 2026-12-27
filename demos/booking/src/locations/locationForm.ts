import type { WeeklyHours } from "@better-apps/scheduling"
import type { TimeRange } from "../availability/moreHours"
import type { Location, Room } from "../server/locations"
import type { PhotoValue } from "./photos"

/** One of a new location's rooms. A form's fields have text, so numbers are text here too. */
export interface RoomValues {
  /** Tells it apart while its name can still be anything. */
  key: string
  name: string
  people: string
  photo: PhotoValue
}

/** What a building is called, where it is and how it looks. */
export interface PlaceFormValues {
  name: string
  address: string
  directions: string
  photo: PhotoValue
}

/** What the form for a new location holds. */
export interface LocationValues extends PlaceFormValues {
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

/** What the dialog for one room starts from: the room as it is, or a new one. */
export const roomFormOf = (room: Room | null) => ({
  name: room?.name ?? "",
  people: String(room?.people ?? 10),
  photo: room?.photo ?? (null as PhotoValue)
})

/** What the dialog that changes a location starts from. */
export const placeFormOf = ({ name, address, directions, photo }: Location): PlaceFormValues => ({
  name,
  address,
  directions,
  photo
})
