import { describe, expect, it } from "vite-plus/test"
import { everyDay, setup, stopTheClock } from "../test/app.js"
import { hoursOn } from "./client.js"
import type { DateOverride, WeeklyHours } from "./records.js"

stopTheClock()

const hours: WeeklyHours = {
  MO: [["09:00", "17:00"]],
  TU: [
    ["09:00", "12:00"],
    ["13:00", "20:00"]
  ]
}
const short: DateOverride["hours"] = [["10:00", "14:00"]]

/** The hours on a date, with the note. Jan 4, 2027 is a Monday. */
const on = (date: string, ...overrides: DateOverride[]) => hoursOn({ hours, overrides }, date)

describe("hoursOn", () => {
  it("goes by the day of the week", () => {
    expect(on("2027-01-04")).toEqual({ hours: hours.MO, note: null })
    expect(on("2027-01-05")).toEqual({ hours: hours.TU, note: null })
    expect(on("2027-01-06")).toEqual({ hours: [], note: null })
  })

  it("goes by an override on its dates, the first and the last one too", () => {
    const half: DateOverride = { from: "2027-01-05", to: "2027-01-07", hours: short, note: "Half-term" }
    expect(["2027-01-04", "2027-01-05", "2027-01-07", "2027-01-08"].map((date) => on(date, half).note)).toEqual([
      null,
      "Half-term",
      "Half-term",
      null
    ])
    expect(on("2027-01-06", half).hours).toEqual(short)
    expect(on("2027-01-06", { date: "2027-01-06", hours: short })).toEqual({ hours: short, note: null })
  })

  it("puts a day off before other hours, and otherwise takes the first", () => {
    const party: DateOverride = { date: "2027-01-05", hours: short, note: "Party" }
    const later: DateOverride = { date: "2027-01-05", hours: [["18:00", "20:00"]], note: "Later" }
    const off: DateOverride = { from: "2027-01-01", to: "2027-01-31", hours: [], note: "Works" }
    expect(on("2027-01-05", party, later)).toEqual({ hours: short, note: "Party" })
    expect(on("2027-01-05", party, off)).toEqual({ hours: [], note: "Works" })
  })

  it("says the same as when the server takes bookings", async () => {
    const { api, as } = setup({ canViewSchedules: () => true })
    const overrides: DateOverride[] = [
      { date: "2027-01-05", hours: short },
      { from: "2027-01-06", to: "2027-01-08", hours: [["11:00", "12:00"]] },
      { date: "2027-01-07", hours: [] }
    ]
    const { schedule } = await api.createSchedule({
      userId: null,
      orgId: "acme",
      name: "North Club",
      timeZone: "Europe/London",
      hours: everyDay(["08:00", "22:00"]),
      overrides
    })
    const { resource } = await api.createResource({ orgId: "acme", scheduleId: schedule.id })
    const dates = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"]
    const { slots } = await api.getAvailability({
      resourceIds: [resource.id],
      from: new Date("2027-01-04T00:00Z"),
      to: new Date("2027-01-09T00:00Z")
    })
    const open = (date: string) =>
      slots
        .map(({ startTime, endTime }) => [startTime.toISOString(), endTime.toISOString()])
        .filter(([start]) => start!.startsWith(date))
        .map((range) => range.map((time) => time.slice(11, 16)))
    const { schedule: shown } = await api.getSchedule({ scheduleId: schedule.id }, as("maya"))
    expect(dates.map((date) => hoursOn(shown, date).hours)).toEqual(dates.map(open))
  })
})
