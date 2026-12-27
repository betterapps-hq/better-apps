import { describe, expect, it } from "vite-plus/test"
import {
  formatDateOf,
  formatDay,
  formatPicked,
  formatRange,
  formatSpan,
  formatTimes,
  formatWeek,
  inZone,
  isoDate,
  midnightOf,
  mondayOf
} from "./dates"

const london = "Europe/London"
const newYork = "America/New_York"

describe("dates in words", () => {
  it("shows a time where someone is, not where the server is", () => {
    const [start, end] = ["2027-01-12T18:00:00Z", "2027-01-12T19:30:00Z"]
    expect(formatTimes(start, end, london)).toBe("6:00 to 7:30 PM")
    expect(formatTimes(start, end, newYork)).toBe("1:00 to 2:30 PM")
    expect(formatTimes("2027-01-12T11:30:00Z", "2027-01-12T12:15:00Z", london)).toBe("11:30 AM to 12:15 PM")
  })

  it("says today by the day it is there", () => {
    const now = new Date("2027-01-12T02:00:00Z")
    expect(formatDay("2027-01-12T18:00:00Z", now, london)).toBe("Today")
    // It's still Monday evening in New York.
    expect(formatDay("2027-01-12T18:00:00Z", now, newYork)).toBe("Tue, Jan 12")
  })

  it("has the year only where it could be another one", () => {
    const today = new Date(2026, 11, 27)
    expect(formatPicked(new Date(2027, 0, 3), today)).toBe("Sun, Jan 3")
    expect(formatPicked(new Date(2027, 11, 26), today)).toBe("Dec 26, 2027")
  })

  it("adds the time of a date that moved away from the usual one", () => {
    const now = new Date("2027-01-01T00:00:00Z")
    const usual = "2027-01-11T11:30:00Z"
    expect(formatDateOf("2027-01-18T11:30:00Z", usual, now, london)).toBe("Mon, Jan 18")
    expect(formatDateOf("2027-01-18T13:30:00Z", usual, now, london)).toBe("Mon, Jan 18, 1:30 PM")
    // The clocks changed in between, and its time of day didn't.
    expect(formatDateOf("2027-04-05T10:30:00Z", usual, now, london)).toBe("Mon, Apr 5")
  })

  it("shortens a span within a month", () => {
    expect(formatRange("2027-02-15", "2027-02-21")).toBe("Feb 15 to 21")
    expect(formatRange("2027-01-30", "2027-02-02")).toBe("Jan 30 to Feb 2")
    expect(formatRange("2027-02-15", "2027-02-15")).toBe("Mon, Feb 15")
    expect(formatSpan("2027-01-11T17:00:00Z", "2027-03-22T17:00:00Z", london)).toBe("Jan 11 to Mar 22")
  })

  it("ends a day at its next midnight, also when the clocks change", () => {
    const day = new Date(2027, 2, 28)
    expect(midnightOf(day, london).toISOString()).toBe("2027-03-28T00:00:00.000Z")
    expect(midnightOf(day, london, 1).toISOString()).toBe("2027-03-28T23:00:00.000Z")
    expect(midnightOf(day, newYork, 7).toISOString()).toBe("2027-04-04T04:00:00.000Z")
  })

  it("starts a week on the Monday someone is in", () => {
    const sundayNight = "2027-01-18T02:00:00Z"
    expect(isoDate(mondayOf(inZone(sundayNight, london)))).toBe("2027-01-18")
    expect(isoDate(mondayOf(inZone(sundayNight, newYork)))).toBe("2027-01-11")
    expect(formatWeek(mondayOf(inZone(sundayNight, newYork)))).toBe("January 11 to 17, 2027")
    expect(formatWeek(mondayOf(inZone("2026-12-30T12:00:00Z", london)))).toBe("December 28 to January 3, 2027")
  })
})
