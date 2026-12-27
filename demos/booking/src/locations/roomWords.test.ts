import { describe, expect, it } from "vite-plus/test"
import type { RoomAddress } from "../server/locations"
import { describePlaces, describePlaceChange } from "./describeRoom"
import { mapsAddress, streetOf } from "./mapsAddress"
import { elsewhere, isPublicIn, placeOf, placeSettings } from "./roomChoice"
import { roomAt, theRoom, TheRoom } from "./roomNames"

const rooms: Record<string, RoomAddress> = {
  hall: {
    id: "hall",
    name: "Hall",
    location: {
      id: "annex",
      name: "The Annex",
      address: "4 Mill Lane, London N1 6BD",
      directions: "Through the teal double doors"
    }
  },
  studio: {
    id: "studio",
    name: "Studio",
    location: { id: "hollis", name: "Hollis Street", address: "", directions: "" }
  }
}

describe("a room in a sentence", () => {
  it("gets “the” when it’s a word, and not when it has a number or a letter", () => {
    expect(["Hall", "Room 4", "Studio B", "The Loft"].map((name) => theRoom({ name }))).toEqual([
      "the Hall",
      "Room 4",
      "Studio B",
      "The Loft"
    ])
    expect(TheRoom({ name: "Hall" })).toBe("The Hall")
    expect(roomAt(rooms.hall!)).toBe("the Hall at The Annex")
  })
})

describe("where someone’s dates are", () => {
  const date = (startTime: string, room: string | null, location: string | null = null) => ({
    startTime: `${startTime}:00Z`,
    location,
    resourceIds: room ? [room] : []
  })
  const places = (...dates: ReturnType<typeof date>[]) => describePlaces(dates, rooms, "Europe/London")

  it("is said once when they’re all in one place", () => {
    expect(places(date("2027-01-12T18:00", "hall"), date("2027-01-19T18:00", "hall"))).toBe(
      "In the Hall at The Annex, 4 Mill Lane, London N1 6BD. Through the teal double doors."
    )
    expect(places(date("2027-01-12T18:00", null, "https://meet.example.com/abc"))).toBe("https://meet.example.com/abc")
  })

  it("has the days in front of each place when there are more", () => {
    expect(
      places(
        date("2027-01-12T18:00", "hall"),
        date("2027-01-19T18:00", "studio"),
        date("2027-01-26T18:00", "hall"),
        date("2027-02-02T18:00", null)
      )
    ).toBe(
      [
        "Tue, Jan 12 and Tue, Jan 26: In the Hall at The Annex, 4 Mill Lane, London N1 6BD. Through the teal double doors.",
        "Tue, Jan 19: In the Studio at Hollis Street."
      ].join("\n")
    )
  })

  it("is left out when nobody said, or its room is gone", () => {
    expect(places(date("2027-01-12T18:00", null))).toBeNull()
    expect(places(date("2027-01-12T18:00", "gone"))).toBeNull()
  })

  it("is told with the time where the reader is", () => {
    expect(
      describePlaceChange({
        title: "Beginner guitar",
        startTime: "2027-01-12T18:00:00Z",
        timeZone: "America/New_York",
        room: rooms.studio!
      })
    ).toBe("On Tuesday, January 12, Beginner guitar is in the Studio at Hollis Street. Same time, 1:00 PM.")
  })
})

describe("picking a place", () => {
  it("starts from the room something has, or from somewhere else", () => {
    expect(placeOf({ resourceIds: ["hall"] })).toBe("hall")
    expect(placeOf({ resourceIds: [] })).toBe(elsewhere)
    expect(placeOf(null)).toBe("")
  })

  it("keeps a room, or an address, and never both", () => {
    expect(placeSettings("hall", "18 Hollis Street")).toEqual({ resourceIds: ["hall"], location: null })
    expect(placeSettings(elsewhere, "18 Hollis Street")).toEqual({ resourceIds: [], location: "18 Hollis Street" })
    expect(placeSettings(elsewhere, "")).toEqual({ resourceIds: [], location: null })
  })

  it("shows everyone a room, but not a link", () => {
    expect(isPublicIn("hall", "", false)).toBe(true)
    expect(isPublicIn("hall", elsewhere, false)).toBe(true)
    expect(isPublicIn(elsewhere, "hall", true)).toBe(false)
    // From one room to another it stays as the host had it.
    expect(isPublicIn("hall", "studio", false)).toBe(false)
  })
})

describe("an address", () => {
  it("opens in Maps, and is short in a list", () => {
    expect(mapsAddress("4 Mill Lane, London N1 6BD")).toContain("4%20Mill%20Lane%2C%20London%20N1%206BD")
    expect(streetOf("4 Mill Lane, London N1 6BD")).toBe("4 Mill Lane")
  })
})
