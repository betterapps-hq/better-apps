import { describe, expect, it } from "vite-plus/test"
import { buildingCalled, closedIn, stretch, takenBy, weekdayHours } from "../../test/rooms"
import { busyIn, inTheWay } from "./roomUse"

const busyTimes = [
  closedIn("Hall", "2027-01-11T19:00", "2027-01-12T09:00"),
  takenBy("Kids’ choir", "Studio", "2027-01-12T16:00", "2027-01-12T17:00"),
  takenBy("Samba band", "Hall", "2027-01-12T16:30", "2027-01-12T17:30"),
  takenBy(null, "Hall", "2027-01-12T18:00", "2027-01-12T18:15"),
  // It's closed on the 13th, from the evening before to the morning after.
  closedIn("Hall", "2027-01-12T19:00", "2027-01-14T09:00"),
  closedIn("Hall", "2027-01-15T19:00", "2027-01-16T09:00"),
  closedIn("Hall", "2027-01-16T12:00", "2027-01-16T13:00"),
  closedIn("Hall", "2027-01-16T18:00", "2027-01-18T09:00")
]
const [hall] = buildingCalled("The Annex", {
  hours: {
    ...weekdayHours,
    SA: [
      ["13:00", "18:00"],
      ["09:00", "12:00"]
    ]
  },
  overrides: [{ date: "2027-01-13", hours: [], note: "painting" }],
  rooms: { Hall: 16 }
}).placed
const why = (from: string, to: string) => inTheWay(hall!, busyIn(hall!, busyTimes), stretch(from, to))

describe("whether a room can be had", () => {
  it("is free around what it has, to the minute", () => {
    expect(why("2027-01-12T15:30", "2027-01-12T16:30")).toBeNull()
    expect(why("2027-01-12T17:30", "2027-01-12T18:00")).toBeNull()
    expect(why("2027-01-12T17:29", "2027-01-12T18:00")).toEqual({
      isClosed: false,
      words: "Samba band, 4:30 to 5:30 PM"
    })
  })

  it("isn’t for something without a name either", () => {
    expect(why("2027-01-12T18:00", "2027-01-12T19:00")).toEqual({ isClosed: false, words: "Taken, 6:00 to 6:15 PM" })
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

  it("says that it’s closed before what it has then", () => {
    expect(why("2027-01-12T17:00", "2027-01-12T19:30")?.words).toBe("The Annex closes at 7 PM")
  })

  it("goes by the hours of the day on which it’s closed", () => {
    // Friday evening is open, and Saturday's hours have nothing to do with it.
    const allDay: [string, string][] = [["00:00", "24:00"]]
    const [room] = buildingCalled("Station", { hours: { FR: allDay, SA: allDay }, rooms: { Platform: 100 } }).placed
    const closed = [closedIn("Platform", "2027-01-17T00:00", "2027-01-22T00:00")]
    expect(inTheWay(room!, closed, stretch("2027-01-15T22:00", "2027-01-16T02:00"))).toBeNull()
    expect(inTheWay(room!, closed, stretch("2027-01-16T22:00", "2027-01-17T02:00"))?.words).toBe("Station is closed")
  })
})
