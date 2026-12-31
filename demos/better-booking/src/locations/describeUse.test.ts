import { describe, expect, it } from "vite-plus/test"
import type { RoomDates, RoomUse } from "../server/roomUses"
import { describeUse } from "./describeUse"

const guitar: RoomDates = {
  count: 18,
  eventId: "first",
  first: "2027-01-12T18:00:00.000Z",
  last: "2027-03-11T18:00:00.000Z",
  timeZone: "Europe/London",
  recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270311T235959Z"
}

const inRoom = (dates: Partial<RoomDates>, use: Partial<RoomUse> = {}) =>
  describeUse({
    kind: "class",
    id: "guitar",
    title: "Beginner guitar",
    guest: null,
    dates: { ...guitar, ...dates },
    ...use
  })

describe("what’s still in a room", () => {
  it("says on which days it’s there, and until when", () => {
    expect(inRoom({})).toEqual({ name: "Beginner guitar", about: "Tuesdays and Thursdays, until Mar 11" })
  })

  it("counts the dates when they’re only some of them, or on no fixed days", () => {
    expect(inRoom({ count: 3, recurrence: null }).about).toBe("3 dates, until Mar 11")
    expect(inRoom({ count: 3, recurrence: "FREQ=MONTHLY;BYDAY=2TU" }).about).toBe("3 dates, until Mar 11")
  })

  it("has the time of a single date, where it is", () => {
    expect(inRoom({ count: 1 }).about).toBe("Tue, Jan 12 at 6 PM")
    expect(inRoom({ count: 1, timeZone: "America/New_York" }).about).toBe("Tue, Jan 12 at 1 PM")
  })

  it("goes by who booked it, and then what", () => {
    expect(inRoom({ count: 1 }, { kind: "booking", title: "Drum lesson", guest: "Sam Okafor" })).toEqual({
      name: "Sam Okafor",
      about: "Drum lesson, Tue, Jan 12 at 6 PM"
    })
  })

  it("has no dates for an event type", () => {
    expect(describeUse({ kind: "eventType", id: "drums", title: "Drum lesson", guest: null, dates: null })).toEqual({
      name: "Drum lesson",
      about: "Event type"
    })
  })
})
