import { describe, expect, it } from "vite-plus/test"
import { buildingCalled, closedIn, takenBy } from "../../test/rooms"
import { timesAround } from "./aroundTime"
import { placeDay } from "./roomDay"
import { takenIn } from "./roomUse"

const hollis = buildingCalled("Hollis Street", { rooms: { Studio: 12, "Room 4": 3 } })
const busyTimes = [
  closedIn("Studio", "2027-01-12T00:00", "2027-01-12T09:00"),
  takenBy("Lunch ukulele", "Studio", "2027-01-12T12:30", "2027-01-12T13:15"),
  takenBy("Guitar lesson", "Room 4", "2027-01-12T14:30", "2027-01-12T15:15"),
  takenBy("Kids’ choir", "Studio", "2027-01-12T16:00", "2027-01-12T17:00"),
  closedIn("Studio", "2027-01-12T19:00", "2027-01-13T09:00"),
  takenBy("Late rehearsal", "Studio", "2027-01-12T19:30", "2027-01-12T21:00"),
  takenBy("Music theory", "Studio", "2027-01-13T17:00", "2027-01-13T18:00")
]
const words = (now: string, building = hollis, own = busyTimes) =>
  placeDay(building, own, new Date(`${now}:00Z`)).rooms.map((room) => [room.isFree, room.now, room.next])

describe("a building’s rooms today", () => {
  it("say what each has now, and what’s next", () => {
    expect(words("2027-01-12T14:50")).toEqual([
      [true, "Free until 4 PM", "2 more today"],
      [false, "Guitar lesson until 3:15 PM", "Free after that"]
    ])
    expect(words("2027-01-12T16:10")).toEqual([
      [false, "Kids’ choir until 5 PM", "1 more today"],
      [true, "Free until 7 PM", "Nothing more today"]
    ])
  })

  it("are taken by something that doesn’t say what it is", () => {
    const hidden = [takenBy(null, "Studio", "2027-01-12T14:00", "2027-01-12T15:00")]
    expect(words("2027-01-12T14:50", hollis, hidden)[0]).toEqual([false, "Taken until 3 PM", "Free after that"])
  })

  it("aren’t free while it’s closed", () => {
    expect(words("2027-01-12T08:00")).toEqual([
      [false, "Opens at 9 AM", "3 today"],
      [false, "Opens at 9 AM", "1 today"]
    ])
    expect(words("2027-01-12T21:30", hollis, [])[1]).toEqual([false, "Closed now", ""])
    expect(words("2027-01-17T12:00")[0]).toEqual([false, "Closed today", ""])
    expect(words("2027-01-14T08:00")[0]).toEqual([false, "Opens at 9 AM", "Nothing today"])
  })

  it("say so while something from the evening before goes on", () => {
    const late = [takenBy("Late session", "Studio", "2027-01-12T23:30", "2027-01-13T01:30")]
    expect(words("2027-01-12T23:45", hollis, late)[0]).toEqual([false, "Late session until 1:30 AM", "Free after that"])
    expect(words("2027-01-13T00:30", hollis, late)[0]).toEqual([false, "Late session until 1:30 AM", "Free after that"])
    expect(words("2027-01-13T10:00", hollis, late)[0]).toEqual([true, "Free until 7 PM", "Nothing more today"])
  })

  it("have bars from its first hour to its last, and longer where something is outside them", () => {
    const { first, last, time, rooms } = placeDay(hollis, busyTimes, new Date("2027-01-12T14:45:00Z"))
    expect([first, last, time]).toEqual([9, 21, 14.75])
    expect(rooms.map(({ taken }) => taken.length)).toEqual([3, 1])
    expect(placeDay(hollis, [], new Date("2027-01-17T12:00:00Z"))).toMatchObject({ first: 0, last: 0 })
  })
})

describe("a room’s day around a time", () => {
  const [studio] = hollis.placed
  const around = (from: string, to: string) =>
    timesAround(studio!, takenIn(studio!, busyTimes), { start: new Date(`${from}:00Z`), end: new Date(`${to}:00Z`) })

  it("has what else is on that day, in hours after midnight there", () => {
    const { open, taken, own } = around("2027-01-12T17:30", "2027-01-12T18:15")
    expect(open).toEqual({ start: 9, end: 19 })
    expect(own).toEqual({ start: 17.5, end: 18.25 })
    expect(taken.map(({ start, end }) => [start, end])).toEqual([
      [12.5, 13.25],
      [16, 17],
      [19.5, 21]
    ])
  })

  it("ends at midnight, and has no hours on a day it’s closed", () => {
    expect(around("2027-01-16T23:00", "2027-01-17T01:00")).toEqual({
      open: null,
      taken: [],
      own: { start: 23, end: 24 }
    })
  })
})
