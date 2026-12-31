import { describe, expect, it } from "vite-plus/test"
import { buildingCalled, eventAt } from "../../test/rooms"
import { layOutRooms } from "./roomsDay"

const hollis = buildingCalled("Hollis Street", {
  overrides: [{ date: "2027-01-13", hours: [], note: "Teacher training" }],
  rooms: { Studio: 12, "Room 4": 3 }
})
const annex = buildingCalled("The Annex", {
  hours: {
    TU: [
      ["14:00", "21:30"],
      ["10:00", "12:00"]
    ]
  },
  rooms: { Hall: 16 }
})
const events: Record<string, ReturnType<typeof eventAt>[]> = {
  Studio: [
    eventAt("Kids’ choir", "2027-01-12T16:00", "2027-01-12T17:00"),
    eventAt("Music theory", "2027-01-13T17:00", "2027-01-13T18:00")
  ],
  Hall: [eventAt("Samba band", "2027-01-12T16:30", "2027-01-12T17:30")]
}
const usesOf = (roomId: string) =>
  (events[roomId] ?? []).map((event) => ({ startTime: event.startTime, endTime: event.endTime, event }))

describe("the calendar by room", () => {
  it("puts every building on the same hours, and marks when each is closed", () => {
    const { first, last, places } = layOutRooms([hollis, annex], usesOf, "2027-01-12")
    expect([first, last]).toEqual([9, 22])
    expect(places.map(({ closed }) => closed)).toEqual([
      [{ start: 19, end: 22 }],
      [
        { start: 9, end: 10 },
        { start: 12, end: 14 },
        { start: 21.5, end: 22 }
      ]
    ])
    expect(
      places.map(({ rooms }) => rooms.map(({ placed }) => placed.map(({ event: use }) => use.event?.title)))
    ).toEqual([[["Kids’ choir"], []], [["Samba band"]]])
  })

  it("keeps what a closed building has in view, and says why it’s closed", () => {
    const { first, last, places } = layOutRooms([hollis], usesOf, "2027-01-13")
    expect([first, last]).toEqual([17, 18])
    expect(places[0]).toMatchObject({ open: [], note: "Teacher training", closed: [{ start: 17, end: 18 }] })
  })

  it("has a working day’s hours when nothing is open or on", () => {
    expect(layOutRooms([hollis], () => [], "2027-01-17")).toMatchObject({ first: 9, last: 17 })
  })
})
