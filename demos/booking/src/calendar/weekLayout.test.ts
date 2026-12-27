import { describe, expect, it } from "vite-plus/test"
import type { CalendarEvent } from "../lib/scheduling"
import { placeEvents } from "./weekLayout"

const event = (from: string, to: string) =>
  ({ startTime: `2027-01-12T${from}:00.000Z`, endTime: `2027-01-12T${to}:00.000Z` }) as CalendarEvent

const placeOn = (date: string, ...events: CalendarEvent[]) =>
  placeEvents(events, date, "Europe/London").map(({ start, end, lane, lanes }) => ({ start, end, lane, lanes }))

const place = (...events: CalendarEvent[]) => placeOn("2027-01-12", ...events)

const from = (startTime: string, endTime: string) =>
  ({ startTime: `${startTime}:00.000Z`, endTime: `${endTime}:00.000Z` }) as CalendarEvent

describe("a day in the calendar", () => {
  it("gives what’s alone the whole width", () => {
    expect(place(event("09:00", "09:45"), event("09:45", "10:30"))).toEqual([
      { start: 9, end: 9.75, lane: 0, lanes: 1 },
      { start: 9.75, end: 10.5, lane: 0, lanes: 1 }
    ])
  })

  it("puts what overlaps side by side, and uses a side again once it’s free", () => {
    const placed = place(
      event("09:00", "12:00"),
      event("09:30", "10:00"),
      event("10:00", "11:00"),
      event("12:00", "13:00")
    )
    expect(placed.map(({ lane, lanes }) => `${lane + 1} of ${lanes}`)).toEqual(["1 of 2", "2 of 2", "2 of 2", "1 of 1"])
  })

  it("shares what goes on past midnight with the next day", () => {
    const late = from("2027-01-12T23:00", "2027-01-13T01:30")
    expect(placeOn("2027-01-11", late)).toEqual([])
    expect(placeOn("2027-01-12", late)).toEqual([{ start: 23, end: 24, lane: 0, lanes: 1 }])
    expect(placeOn("2027-01-13", late, event("09:00", "09:45"))).toEqual([{ start: 0, end: 1.5, lane: 0, lanes: 1 }])
    expect(placeOn("2027-01-14", late)).toEqual([])
  })

  it("is full when something goes on all through it, and leaves out what ended as it began", () => {
    const festival = from("2027-01-11T18:00", "2027-01-13T12:00")
    expect(place(from("2027-01-11T22:00", "2027-01-12T00:00"), festival)).toEqual([
      { start: 0, end: 24, lane: 0, lanes: 1 }
    ])
  })

  it("keeps something at its length when the clocks change during it", () => {
    // In London, 1:30 AM comes twice that night.
    expect(placeOn("2027-10-31", from("2027-10-31T00:15", "2027-10-31T01:15"))).toEqual([
      { start: 1.25, end: 2.25, lane: 0, lanes: 1 }
    ])
  })
})
