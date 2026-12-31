import { expect, it } from "vite-plus/test"
import { datesIn } from "./dates"

const dates = datesIn("America/New_York")
/** 1 AM in New York, on a Wednesday. */
const now = new Date("2027-01-13T06:00:00Z")
const today = new Date("2027-01-13T05:10:00Z")
const yesterday = new Date("2027-01-13T04:50:00Z")
const sunday = new Date("2027-01-10T18:00:00Z")
const before = new Date("2026-12-20T18:00:00Z")

it("knows which day it is where someone is", () => {
  expect(dates.isSameDay(now, today)).toBe(true)
  expect(dates.isSameDay(now, yesterday)).toBe(false)
  expect(dates.dayKey(yesterday)).toBe("2027-01-12")
  expect(dates.dayOf("2027-01-12").toISOString()).toBe("2027-01-12T05:00:00.000Z")
  expect(dates.keyBefore(now, 13)).toBe("2026-12-31")
})

it("writes days the way people say them", () => {
  const days = [today, yesterday, sunday, before]
  expect(days.map((day) => dates.heading(day, now))).toEqual(["Today", "Yesterday", "Sunday", "Sunday, December 20"])
  expect(days.map((day) => dates.fullHeading(day, now))).toEqual([
    "Today, January 13",
    "Yesterday",
    "Sunday, January 10",
    "Sunday, December 20"
  ])
  expect(days.map((day) => dates.ago(day, now))).toEqual(["today at 12:10 AM", "yesterday", "Sunday", "December 20"])
})

it("writes times", () => {
  expect(dates.time(sunday)).toBe("1:00 PM")
  expect(dates.day(sunday)).toBe("January 10")
  expect(dates.shortDay(before)).toBe("Dec 20")
  expect(dates.moment(sunday)).toBe("January 10, 1:00 PM")
  expect(dates.sortable(sunday)).toBe("2027-01-10 13:00")
})
