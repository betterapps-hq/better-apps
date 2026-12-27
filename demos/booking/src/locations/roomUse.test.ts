import { describe, expect, it } from "vite-plus/test"
import { buildingCalled, eventIn, stretch, weekdayHours } from "../../test/rooms"
import { inTheWay, usesOf } from "./roomUse"

const events = [
  eventIn("Hall", "Samba band", "2027-01-12T16:30", "2027-01-12T17:30"),
  eventIn("Studio", "Kids’ choir", "2027-01-12T16:00", "2027-01-12T17:00")
]
const [hall] = buildingCalled("The Annex", {
  hours: {
    ...weekdayHours,
    SA: [
      ["09:00", "12:00"],
      ["13:00", "18:00"]
    ]
  },
  overrides: [{ date: "2027-01-13", hours: [], note: "painting" }],
  rooms: { Hall: 16 }
}).placed
const why = (from: string, to: string, room = hall!) => inTheWay(room, usesOf(room, events), stretch(from, to))

describe("whether a room can be had", () => {
  it("is free around what it has, to the minute", () => {
    expect(why("2027-01-12T15:30", "2027-01-12T16:30")).toBeNull()
    expect(why("2027-01-12T17:30", "2027-01-12T19:00")).toBeNull()
    expect(why("2027-01-12T17:29", "2027-01-12T18:00")).toEqual({
      isClosed: false,
      words: "Samba band, 4:30 to 5:30 PM"
    })
  })

  it("isn’t while its building is closed, and says why", () => {
    expect(why("2027-01-12T18:30", "2027-01-12T19:30")).toEqual({
      isClosed: true,
      words: "The Annex closes at 7 PM"
    })
    expect(why("2027-01-12T08:00", "2027-01-12T10:00")?.words).toBe("The Annex opens at 9 AM")
    expect(why("2027-01-13T10:00", "2027-01-13T11:00")?.words).toBe("The Annex is closed, painting")
    expect(why("2027-01-17T10:00", "2027-01-17T11:00")?.words).toBe("The Annex is closed")
    expect(why("2027-01-16T11:30", "2027-01-16T13:30")?.words).toBe(
      "The Annex is only open 9 AM to 12 PM and 1 PM to 6 PM"
    )
  })

  it("goes on past midnight when both days are open then", () => {
    const allDay: [string, string][] = [["00:00", "24:00"]]
    const [room] = buildingCalled("Station", { hours: { FR: allDay, SA: allDay }, rooms: { Hall: 100 } }).placed
    expect(why("2027-01-15T22:00", "2027-01-16T02:00", room)).toBeNull()
    expect(why("2027-01-16T22:00", "2027-01-17T02:00", room)?.words).toBe("Station is closed")
  })

  it("counts hours that follow each other as one", () => {
    const [room] = buildingCalled("Loft", {
      hours: {
        TU: [
          ["12:00", "18:00"],
          ["09:00", "12:00"]
        ]
      },
      rooms: { Attic: 4 }
    }).placed
    expect(why("2027-01-12T11:00", "2027-01-12T13:00", room)).toBeNull()
  })
})
