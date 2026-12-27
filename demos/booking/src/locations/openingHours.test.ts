import { describe, expect, it } from "vite-plus/test"
import { buildingCalled, weekdayHours } from "../../test/rooms"
import { changesAhead, describeChange, describeClosed, describeWeek, hoursOn, openNow } from "./openingHours"

const halfTerm = { from: "2027-02-15", to: "2027-02-21", hours: [], note: "half-term" }
const { schedule } = buildingCalled("Hollis Street", {
  hours: { ...weekdayHours, SA: [["09:00", "14:00"]] },
  overrides: [
    { date: "2027-01-23", hours: [["09:00", "13:00"]], note: "student concert" },
    { date: "2027-02-16", hours: [["10:00", "12:00"]], note: null },
    halfTerm
  ]
})
const at = (local: string) => new Date(`${local}:00Z`)
const during = (local: string) => openNow(schedule, at(local))

describe("a building’s opening hours", () => {
  it("are its weekday’s, unless that date is different", () => {
    expect(hoursOn(schedule, "2027-01-12")).toEqual([["09:00", "19:00"]])
    expect(hoursOn(schedule, "2027-01-10")).toEqual([])
    expect(hoursOn(schedule, "2027-01-23")).toEqual([["09:00", "13:00"]])
    // It has hours of its own in a week that's off, and the week off goes first.
    expect(hoursOn(schedule, "2027-02-16")).toEqual([])
  })

  it("say until when it’s open, or when it opens again", () => {
    expect(during("2027-01-12T14:50")).toEqual({ isOpen: true, words: "Open until 7 PM" })
    expect(during("2027-01-12T08:00")).toEqual({ isOpen: false, words: "Opens at 9 AM" })
    expect(during("2027-01-12T19:00")).toEqual({ isOpen: false, words: "Opens tomorrow at 9 AM" })
    expect(during("2027-01-16T15:00")).toEqual({ isOpen: false, words: "Opens Monday at 9 AM" })
    expect(during("2027-02-13T15:00")).toEqual({ isOpen: false, words: "Opens Feb 22 at 9 AM" })
  })

  it("are read where the building is", () => {
    const newYork = buildingCalled("Broadway", { timeZone: "America/New_York" }).schedule
    expect(openNow(newYork, at("2027-01-12T13:00")).words).toBe("Opens at 9 AM")
    expect(openNow(newYork, at("2027-01-12T23:00")).words).toBe("Open until 7 PM")
  })

  it("can be all day, or never", () => {
    const always = buildingCalled("Station", { hours: { TU: [["00:00", "24:00"]] } }).schedule
    expect(openNow(always, at("2027-01-12T03:00"))).toEqual({ isOpen: true, words: "Open all day" })
    expect(openNow(buildingCalled("Barn", { hours: {} }).schedule, at("2027-01-12T12:00")).words).toBe("Closed")
  })
})

describe("opening hours in words", () => {
  it("take days with the same hours together", () => {
    expect(describeWeek(schedule)).toBe("Mon to Fri, 9 AM to 7 PM. Sat, 9 AM to 2 PM")
    const evenings: [string, string][] = [["18:00", "24:00"]]
    expect(describeWeek({ hours: { MO: evenings, WE: evenings, FR: evenings } })).toBe(
      "Mon, Wed and Fri, 6 PM to midnight"
    )
    expect(describeWeek({ hours: {} })).toBe("No opening hours yet")
  })

  it("list the dates that are different and aren’t over, the soonest first", () => {
    const now = at("2027-01-24T12:00")
    const ahead = changesAhead(schedule, now)
    expect(ahead.map(({ from, to }) => [from, to])).toEqual([
      ["2027-02-15", "2027-02-21"],
      ["2027-02-16", "2027-02-16"]
    ])
    expect(ahead.map((change) => describeChange(schedule, change))).toEqual([
      "Closed Feb 15 to 21, half-term",
      "Open 10 AM to 12 PM, Tue, Feb 16"
    ])
    const [concert] = changesAhead(schedule, at("2027-01-12T12:00"))
    expect(describeChange(schedule, concert!)).toBe("Closes at 1 PM on Sat, Jan 23, student concert")
  })

  it("say which days it’s closed", () => {
    expect(describeClosed(schedule, at("2027-01-12T12:00"))).toBe("Closed Sundays and Feb 15 to 21")
    const everyDay = Object.fromEntries(
      ["MO", "TU", "WE", "TH", "FR", "SA", "SU"].map((name) => [name, [["09:00", "17:00"]]])
    )
    expect(describeClosed(buildingCalled("Annex", { hours: everyDay }).schedule, at("2027-01-12T12:00"))).toBe(
      "Every day, 9 AM to 5 PM"
    )
  })
})
