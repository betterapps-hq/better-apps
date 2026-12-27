import { describe, expect, it } from "vite-plus/test"
import type { BookingEvent } from "../lib/scheduling"
import { calendarFile } from "./calendarFile"
import { describeDates, usualRoomId } from "./myRooms"

const at = (day: string, from: string, to: string, hosts = ["Ada Lovelace"]) =>
  ({
    startTime: `2027-${day}T${from}:00Z`,
    endTime: `2027-${day}T${to}:00Z`,
    hosts: hosts.map((name) => ({ name }))
  }) as unknown as BookingEvent
const describeIn = (...dates: BookingEvent[]) => describeDates(dates, "Europe/London")

describe("what someone booked in a line", () => {
  it("has the day and the time that its dates share", () => {
    expect(describeIn(at("01-11", "17:00", "18:00"))).toBe("With Ada Lovelace")
    expect(describeIn(at("01-11", "17:00", "18:00"), at("01-18", "17:00", "18:00"))).toBe(
      "Mondays with Ada Lovelace, 5:00 to 6:00 PM"
    )
    expect(describeIn(at("01-11", "17:00", "18:00"), at("01-14", "17:00", "18:00"))).toBe(
      "Mondays and Thursdays with Ada Lovelace, 5:00 to 6:00 PM"
    )
  })

  it("only counts them when they don’t", () => {
    expect(describeIn(at("01-11", "17:00", "18:00"), at("01-18", "09:00", "10:00"))).toBe("2 dates with Ada Lovelace")
  })
})

describe("the usual room", () => {
  const inRooms = (...rooms: string[]) => usualRoomId(rooms.map((room) => ({ resourceIds: room ? [room] : [] })))

  it("is where most dates are", () => {
    expect(inRooms("studio", "hall", "studio")).toBe("studio")
    expect(inRooms("studio", "")).toBe("studio")
  })

  it("isn’t any when two are used as much, or none are", () => {
    expect(inRooms("studio", "hall")).toBeUndefined()
    expect(inRooms("", "")).toBeUndefined()
  })
})

describe("a file for someone’s calendar", () => {
  const lesson = {
    id: "date-1",
    title: "Music theory, part 2; scales",
    startTime: "2027-01-18T17:00:00.000Z",
    endTime: "2027-01-18T18:00:00.000Z",
    sequence: 3
  }
  const linesOf = (where: string | null) =>
    decodeURIComponent(calendarFile(lesson, where).slice("data:text/calendar;charset=utf-8,".length)).split("\r\n")

  it("has when and where it is, with what means something in such a file escaped", () => {
    const lines = linesOf("Studio 2")
    expect(lines).toEqual(
      expect.arrayContaining([
        "UID:date-1",
        "SEQUENCE:3",
        "DTSTART:20270118T170000Z",
        "DTEND:20270118T180000Z",
        String.raw`SUMMARY:Music theory\, part 2\; scales`,
        "LOCATION:Studio 2"
      ])
    )
    expect(linesOf(null).some((line) => line.startsWith("LOCATION"))).toBe(false)
  })

  it("breaks long lines, and reads the same once they’re joined", () => {
    const where = "the Hall at The Annex, 4 Mill Lane, London N1 6BD. Through the teal double doors, straight ahead. 🎸"
    const lines = linesOf(where)
    const encoder = new TextEncoder()
    expect(lines.every((line) => encoder.encode(line).length <= 75)).toBe(true)
    expect(lines.join("\r\n").replaceAll("\r\n ", "").replaceAll("\\,", ",")).toContain(`LOCATION:${where}`)
  })
})
