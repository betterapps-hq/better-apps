import { describe, expect, it } from "vite-plus/test"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, timeZone } from "../../test/studio"
import type { Series } from "../lib/scheduling"
import { canSkip, datesOf, settingsOf, valuesOf } from "./classForm"

stopTheClock()

const day = (month: number, date: number) => new Date(2027, month - 1, date)

/** The rooms of a class that isn't in one. */
const noRooms = { picked: null, dates: [] }

/** A new class's form, for Tuesdays and Thursdays. */
const filledIn = () => ({
  ...valuesOf(null, "grace"),
  title: "Beginner guitar",
  first: day(1, 12),
  last: day(1, 28),
  otherDays: ["TH" as const],
  // Only the second is a day it can skip. They picked the others before they changed when the class is.
  daysOff: [day(1, 12), day(1, 19), day(1, 20), day(2, 2)],
  signUpFor: "date" as const
})

describe("a new class’s form", () => {
  it("skips the days off that are on one of its days, but never its first", () => {
    const { first, last, otherDays } = filledIn()
    const days = { first, last, otherDays }
    expect(canSkip(day(1, 19), days)).toBe(true)
    expect(canSkip(day(1, 28), days)).toBe(true)
    expect(canSkip(first, days)).toBe(false)
    expect(canSkip(day(1, 20), days)).toBe(false)
    expect(canSkip(day(2, 2), days)).toBe(false)
  })

  it("makes a class on exactly the dates it says", async () => {
    const { scheduling, as, orgId } = await openStudio()
    const values = filledIn()
    const { seriesId } = await scheduling.createEvent(
      { ...settingsOf(values, noRooms), ...datesOf(values), timeZone, bookedAsWhole: false, isPublic: true },
      as("grace")
    )
    const { events } = await scheduling.listEvents({ orgId, seriesId: seriesId!, limit: 100 })
    expect(events.map(({ startTime }) => startTime.toISOString().slice(0, 16))).toEqual([
      "2027-01-12T18:00",
      "2027-01-14T18:00",
      "2027-01-21T18:00",
      "2027-01-26T18:00",
      "2027-01-28T18:00"
    ])
  })

  it("keeps everything when a class is opened and saved again", async () => {
    const { scheduling, as } = await openStudio()
    const values = { ...filledIn(), question: "Do you have a guitar?", capacity: "12", confirmWithin: 120 }
    const settings = settingsOf(values, noRooms)
    const { seriesId } = await scheduling.createEvent(
      { ...settings, ...datesOf(values), timeZone, isPublic: true },
      as("grace")
    )
    const { series } = await scheduling.getSeries({ seriesId: seriesId! }, as("grace"))
    // As it gets to the page.
    const opened = (await Response.json(series).json()) as Series
    expect(settingsOf(valuesOf(opened, "ada"), noRooms)).toEqual(settings)
  })
})
