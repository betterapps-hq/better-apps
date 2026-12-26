import { describe, expect, it } from "vite-plus/test"
import { chance } from "../test/random.js"
import { addDays, datesBetween, weekdayOf, weekdays } from "./localTime.js"
import { localTimeAt } from "./localTime.js"
import { plannedDates, readRule, shiftRule, withEnd } from "./recurrence.js"

const london = "Europe/London"
const datesOf = (
  recurrence: string,
  startTime: string,
  { most = 100, timeZone = london, excludedDates = null as string[] | null } = {}
) => plannedDates({ recurrence, startTime, timeZone, excludedDates }, { most }).map(({ date }) => date)

describe("a rule", () => {
  it.each([
    ["FREQ=WEEKLY;BYDAY=TU,TH;COUNT=5", "2027-01-12", ["01-12", "01-14", "01-19", "01-21", "01-26"]],
    ["FREQ=WEEKLY;INTERVAL=2;UNTIL=20270223", "2027-01-12", ["01-12", "01-26", "02-09", "02-23"]],
    ["FREQ=MONTHLY;BYDAY=2TU;COUNT=3", "2027-01-12", ["01-12", "02-09", "03-09"]],
    ["FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3", "2027-01-29", ["01-29", "02-26", "03-31"]],
    ["FREQ=MONTHLY;COUNT=4", "2027-01-31", ["01-31", "03-31", "05-31", "07-31"]],
    ["freq=daily;count=2", "2027-01-31", ["01-31", "02-01"]],
    ["FREQ=YEARLY;COUNT=1", "2027-02-03", ["02-03"]]
  ])("gives the days of %s", (recurrence, first, expected) => {
    expect(datesOf(recurrence, `${first}T18:00`)).toEqual(expected.map((day) => `2027-${day}`))
  })

  it.each([
    ["FREQ=WEEKLY;COUNT=2;UNTIL=20270601", "not both"],
    ["FREQ=WEEKLY;BYHOUR=9", "Leave out `BYHOUR`"],
    ["DTSTART=20270101;FREQ=WEEKLY", "Leave out `DTSTART`"],
    ["FREQ=HOURLY", "It needs a `FREQ`"],
    ["COUNT=3", "It needs a `FREQ`"],
    ["RRULE:FREQ=WEEKLY", "isn't a part of a rule"],
    ["FREQ=WEEKLY;", "isn't a part of a rule"],
    ["FREQ=WEEKLY;FREQ=DAILY", "twice"],
    ["FREQ=WEEKLY;COUNT=0", "`COUNT` can't be `0`"],
    ["FREQ=WEEKLY;INTERVAL=1.5", "`INTERVAL` can't be"],
    ["FREQ=WEEKLY;UNTIL=20270601T120000Z", "a date without a time"],
    ["FREQ=WEEKLY;UNTIL=20270230", "a date without a time"],
    ["FREQ=WEEKLY;BYDAY=XX", "`BYDAY` can't be `XX`"],
    ["FREQ=WEEKLY;BYDAY=TU,", "`BYDAY` can't be"],
    ["FREQ=WEEKLY;WKST=1", "`WKST` can't be"],
    ["FREQ=WEEKLY;BYDAY=2TU", "doesn't allow"],
    ["FREQ=WEEKLY;BYMONTHDAY=3", "doesn't allow"],
    ["FREQ=MONTHLY;BYMONTHDAY=32", "`BYMONTHDAY` can't be `32`"],
    ["FREQ=MONTHLY;BYMONTHDAY=0", "`BYMONTHDAY` can't be"],
    ["FREQ=YEARLY;BYMONTH=13", "`BYMONTH` can't be"],
    ["FREQ=YEARLY;BYYEARDAY=367", "`BYYEARDAY` can't be"],
    ["FREQ=MONTHLY;BYYEARDAY=3", "doesn't allow"],
    ["FREQ=MONTHLY;BYSETPOS=1", "doesn't allow"]
  ])("refuses %s", (text, problem) => {
    expect(readRule(text)).toEqual({ problem: expect.stringContaining(problem) as string })
  })

  it("keeps its local time when the clocks change, and skips a time that doesn't exist", () => {
    const planned = plannedDates(
      { recurrence: "FREQ=DAILY;COUNT=3", startTime: "2027-03-27T01:30", timeZone: london, excludedDates: null },
      { most: 10 }
    )
    // The clocks jump from 1:00 to 2:00 on the 28th, so it isn't one of the three.
    expect(planned).toEqual([
      { date: "2027-03-27", startTime: new Date("2027-03-27T01:30:00Z") },
      { date: "2027-03-29", startTime: new Date("2027-03-29T00:30:00Z") },
      { date: "2027-03-30", startTime: new Date("2027-03-30T00:30:00Z") }
    ])
  })

  it("stops at a day, or after as many as were asked for", () => {
    const weekly_ = { recurrence: "FREQ=WEEKLY", startTime: "2027-01-12T18:00", timeZone: london, excludedDates: null }
    expect(plannedDates(weekly_, { to: "2027-01-26", most: 100 })).toHaveLength(3)
    expect(plannedDates(weekly_, { to: "2030-01-01", most: 7 })).toHaveLength(7)
    expect(plannedDates(weekly_, { to: "2027-01-11", most: 7 })).toEqual([])
  })

  it("leaves out days, which count towards a number of dates and not towards how many were asked for", () => {
    const [first, excludedDates] = ["2027-01-12T18:00", ["2026-12-25", "2027-01-19", "2027-01-20", "2027-02-02"]]
    expect(datesOf("FREQ=WEEKLY;COUNT=5", first, { excludedDates })).toEqual(["2027-01-12", "2027-01-26", "2027-02-09"])
    expect(datesOf("FREQ=WEEKLY;UNTIL=20270202", first, { excludedDates })).toEqual(["2027-01-12", "2027-01-26"])
    expect(datesOf("FREQ=WEEKLY", first, { excludedDates, most: 2 })).toEqual(["2027-01-12", "2027-01-26"])
    expect(datesOf("FREQ=WEEKLY;COUNT=5", first, { excludedDates: [] })).toHaveLength(5)
  })

  it("gives nothing for days that never come", () => {
    expect(datesOf("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30;COUNT=3", "2027-02-01T10:00")).toEqual([])
  })

  it("gets another end", () => {
    const rule = "FREQ=WEEKLY;BYDAY=TU;COUNT=4"
    expect(withEnd(rule, { until: "2027-02-01" })).toBe("FREQ=WEEKLY;BYDAY=TU;UNTIL=20270201")
    expect(withEnd(rule, { count: 9 })).toBe("FREQ=WEEKLY;BYDAY=TU;COUNT=9")
    expect(withEnd(rule)).toBe("FREQ=WEEKLY;BYDAY=TU")
  })

  it("moves to other days, unless it names them by the month", () => {
    expect(shiftRule("FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270201", -1)).toBe("FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270131")
    expect(shiftRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH", -1)).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;WKST=SU")
    expect(shiftRule("FREQ=MONTHLY;BYDAY=2TU", 1)).toBeNull()
    expect(shiftRule("FREQ=WEEKLY;BYMONTH=6", 1)).toBeNull()
    expect(shiftRule("FREQ=MONTHLY;BYDAY=2TU", 0)).toBe("FREQ=MONTHLY;BYDAY=2TU")
  })
})

describe("a local time", () => {
  it.each([
    ["2027-01-12T18:00:00Z", london, "2027-01-12T18:00"],
    ["2027-07-12T18:00:00Z", london, "2027-07-12T19:00"],
    ["2027-03-28T09:00:00Z", london, "2027-03-28T10:00"],
    ["2027-10-31T09:00:00Z", london, "2027-10-31T09:00"],
    ["2027-11-07T17:15:00Z", "America/New_York", "2027-11-07T12:15"],
    ["2027-04-04T09:00:00Z", "Australia/Lord_Howe", "2027-04-04T19:30"],
    ["2027-01-12T18:20:00Z", "Asia/Kathmandu", "2027-01-13T00:05"],
    // The clocks go from midnight to 1:00 there, so 1:30 is half an hour into the day.
    ["2027-04-29T22:30:00Z", "Africa/Cairo", "2027-04-30T01:30"],
    // It's 1:30 twice that night.
    ["2027-11-07T05:30:00Z", "America/New_York", "2027-11-07T01:30"],
    ["2027-11-07T06:30:00Z", "America/New_York", "2027-11-07T01:30"]
  ])("of %s in %s", (moment, timeZone, expected) => {
    expect(localTimeAt(new Date(moment), timeZone)).toBe(expected)
  })
})

/** The slow way to the same days: every day there is, and whether the rule means it. */
function simplyDatesOf(rule: Record<string, string>, first: string, last: string): string[] {
  const interval = Number(rule["INTERVAL"] ?? 1)
  const byDay = rule["BYDAY"]?.split(",") ?? null
  const byMonthDay = rule["BYMONTHDAY"]?.split(",").map(Number) ?? null
  const [year, month, day] = first.split("-").map(Number) as [number, number, number]
  const monthsSince = (date: string) => (Number(date.slice(0, 4)) - year) * 12 + Number(date.slice(5, 7)) - month
  const weekStart = (date: string) => {
    const starts = weekdays.indexOf((rule["WKST"] ?? "MO") as "MO")
    return addDays(date, -((weekdays.indexOf(weekdayOf(date)) - starts + 7) % 7))
  }
  const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000
  return datesBetween(first, last).filter((date) => {
    const isWeekday = byDay === null || byDay.includes(weekdayOf(date))
    if (rule["FREQ"] === "DAILY") {
      return daysBetween(first, date) % interval === 0 && isWeekday
    }
    if (rule["FREQ"] === "WEEKLY") {
      const isInWeek = (daysBetween(weekStart(first), weekStart(date)) / 7) % interval === 0
      return isInWeek && (byDay === null ? weekdayOf(date) === weekdayOf(first) : isWeekday)
    }
    const wanted = byMonthDay ?? [day]
    const length = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate()
    return (
      monthsSince(date) % interval === 0 &&
      wanted.some((one) => (one > 0 ? one : length + 1 + one) === Number(date.slice(8)))
    )
  })
}

describe("random rules", () => {
  it("give the days that a simple look at every day gives, also after they move", () => {
    const wrong: string[] = []
    for (let seed = 1; seed <= Number(process.env["SEEDS"] ?? 300); seed += 1) {
      const { below, isLikely, pick } = chance(seed)
      const some = <Value>(values: readonly Value[]) => values.filter(() => isLikely(0.4))
      const frequency = pick(["DAILY", "WEEKLY", "WEEKLY", "MONTHLY"])
      const days = some(weekdays)
      const monthDays = some([1, 5, 15, 29, 30, 31, -1, -3])
      const rule: Record<string, string> = {
        FREQ: frequency,
        INTERVAL: String(pick([1, 1, 2, 3, 5])),
        ...(frequency !== "MONTHLY" && days.length > 0 ? { BYDAY: days.join(",") } : {}),
        ...(frequency === "MONTHLY" && monthDays.length > 0 ? { BYMONTHDAY: monthDays.join(",") } : {}),
        ...(frequency === "WEEKLY" && isLikely(0.3) ? { WKST: pick(weekdays) } : {})
      }
      const from = addDays("2027-01-01", below(700))
      // It starts on one of its own days, as `startTime` has to.
      const first = simplyDatesOf(rule, from, addDays(from, 400))[0] ?? from
      const last = addDays(first, 420)
      const text = Object.entries(rule)
        .map((part) => part.join("="))
        .join(";")
      const expected = simplyDatesOf(rule, first, last)
      const found = (recurrence: string, start: string, to: string) =>
        plannedDates(
          { recurrence, startTime: `${start}T12:00`, timeZone: london, excludedDates: null },
          { to, most: 1000 }
        ).map(({ date }) => date)
      const by = below(25) - 12
      const moved = shiftRule(text, by)
      const daysMoved = frequency === "MONTHLY" ? 0 : by
      const after = found(moved ?? text, addDays(first, daysMoved), addDays(last, daysMoved))
      const isRight =
        found(text, first, last).join() === expected.join() &&
        after.join() === expected.map((date) => addDays(date, daysMoved)).join() &&
        (moved === null) === (frequency === "MONTHLY" && by !== 0)
      if (!isRight) {
        wrong.push(`seed ${seed}: ${text} from ${first}, moved by ${by} to ${moved}`)
      }
    }
    expect(wrong).toEqual([])
  })
})
