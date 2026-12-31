import { describe, expect, it } from "vite-plus/test"
import { momentAt } from "../lib/dates"
import { formatClockRange, formatDayHours, formatLength, minutesOf, timeAt } from "./clock"

describe("times of day", () => {
  it("go to minutes and back, up to midnight at the end", () => {
    for (const time of ["00:00", "09:30", "23:45", "24:00"]) {
      expect(timeAt(minutesOf(time))).toBe(time)
    }
  })

  it("are said in as few words as they need", () => {
    expect(formatClockRange(["13:30", "17:00"])).toBe("1:30 to 5:00 PM")
    expect(formatClockRange(["09:00", "24:00"])).toBe("9:00 AM to midnight")
    expect(
      formatDayHours([
        ["10:00", "12:30"],
        ["14:00", "21:00"]
      ])
    ).toBe("10 AM to 12:30 PM and 2 PM to 9 PM")
    expect(formatDayHours([["00:00", "24:00"]])).toBe("all day")
  })

  it("say how long something takes", () => {
    expect([45, 60, 90, 120].map(formatLength)).toEqual(["45 min", "1 hour", "90 min", "2 hours"])
  })

  it("are the same time on a day somewhere, whatever zone this computer is in", () => {
    const summer = new Date(2027, 6, 12)
    expect(momentAt(summer, "18:00", "Europe/London").toISOString()).toBe("2027-07-12T17:00:00.000Z")
    expect(momentAt(summer, "18:00", "America/New_York").toISOString()).toBe("2027-07-12T22:00:00.000Z")
  })
})
