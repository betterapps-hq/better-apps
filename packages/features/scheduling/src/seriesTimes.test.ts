import { describe, expect, it } from "vite-plus/test"
import { plannedDates } from "./recurrence.js"
import { endPlan, movePlan, plannedFrom, stopPlan, type Plan } from "./seriesTimes.js"

const at = (text: string) => new Date(`${text}:00Z`)
const datesOf = (plan: Plan, most = 20) => plannedDates(plan, { most }).map(({ startTime }) => startTime.toISOString())
const daysOf = (plan: Plan, most?: number) => datesOf(plan, most).map((time) => time.slice(5, 10))

const tuesdays: Plan = {
  recurrence: "FREQ=WEEKLY;COUNT=6",
  startTime: "2027-01-05T18:00",
  timeZone: "UTC",
  excludedDates: null,
  plannedUntil: "2027-02-09"
}

describe("a rule that moves", () => {
  it("starts over with the first day that moves, and has as many left", () => {
    const moved = movePlan(tuesdays, { from: at("2027-01-19T18:00"), days: 2, time: "19:30", timeZone: "UTC" })
    expect(moved).toMatchObject({
      recurrence: "FREQ=WEEKLY;COUNT=4",
      startTime: "2027-01-21T19:30",
      plannedUntil: "2027-02-11"
    })
    expect(daysOf(moved)).toEqual(["01-21", "01-28", "02-04", "02-11"])
  })

  it("keeps the weeks it's on, whichever of its days comes first", () => {
    const every2nd: Plan = {
      ...tuesdays,
      recurrence: "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH,SU;UNTIL=20270311",
      plannedUntil: "2027-03-07"
    }
    expect(daysOf(every2nd)).toEqual([
      "01-05",
      "01-07",
      "01-10",
      "01-19",
      "01-21",
      "01-24",
      "02-02",
      "02-04",
      "02-07",
      "02-16",
      "02-18",
      "02-21",
      "03-02",
      "03-04",
      "03-07"
    ])
    // From a Sunday on, and all of them a day later, so that Sunday's class is on the Monday of the next week.
    const moved = movePlan(every2nd, { from: at("2027-01-24T00:00"), days: 1, time: "18:00", timeZone: "UTC" })
    expect(daysOf(moved)).toEqual([
      "01-25",
      "02-03",
      "02-05",
      "02-08",
      "02-17",
      "02-19",
      "02-22",
      "03-03",
      "03-05",
      "03-08"
    ])
  })

  it("only changes the time of day when it goes by the month", () => {
    const monthly: Plan = {
      recurrence: "FREQ=MONTHLY;BYDAY=2TU",
      startTime: "2027-01-12T18:00",
      timeZone: "UTC",
      excludedDates: null,
      plannedUntil: "2027-12-14"
    }
    const move = { from: at("2027-02-01T00:00"), time: "10:00", timeZone: "UTC" }
    expect(datesOf(movePlan(monthly, { ...move, days: 0 }), 2)).toEqual([
      "2027-02-09T10:00:00.000Z",
      "2027-03-09T10:00:00.000Z"
    ])
    expect(() => movePlan(monthly, { ...move, days: 1 })).toThrow("it keeps its days")
  })

  it("counts the days that have the new time, and leaves out the ones without it", () => {
    const nightly: Plan = {
      recurrence: "FREQ=DAILY;COUNT=5",
      startTime: "2027-03-26T20:00",
      timeZone: "Europe/London",
      excludedDates: null,
      plannedUntil: "2027-03-30"
    }
    // The clocks jump from 1:00 to 2:00 on 28 March.
    const moved = movePlan(nightly, { from: at("2027-03-26T00:00"), days: 0, time: "01:30", timeZone: "Europe/London" })
    expect(moved.recurrence).toBe("FREQ=DAILY;COUNT=4")
    expect(daysOf(moved)).toEqual(["03-26", "03-27", "03-29", "03-30"])
  })

  it("moves a gap on the calendar too, and still counts it", () => {
    const plan = { ...tuesdays, excludedDates: ["2027-01-12", "2027-01-26", "2027-02-09"], plannedUntil: "2027-02-02" }
    expect(daysOf(plan)).toEqual(["01-05", "01-19", "02-02"])
    const moved = movePlan(plan, { from: at("2027-01-05T18:00"), days: 1, time: "18:00", timeZone: "UTC" })
    expect(moved.recurrence).toBe("FREQ=WEEKLY;COUNT=5")
    expect(daysOf(moved)).toEqual(["01-06", "01-20", "02-03"])
    // From a day that's left out on, it starts over with the one after it.
    const later = movePlan(plan, { from: at("2027-01-12T18:00"), days: 1, time: "18:00", timeZone: "UTC" })
    expect(later).toMatchObject({ recurrence: "FREQ=WEEKLY;COUNT=3", startTime: "2027-01-20T18:00" })
    expect(daysOf(later)).toEqual(["01-20", "02-03"])
  })

  it("keeps the day of a holiday for the dates that aren't on the calendar yet", () => {
    // A Tuesday that's a gap, then a Tuesday and a Wednesday that are later than what's planned.
    const excludedDates = ["2027-01-12", "2027-02-23", "2027-03-03"]
    const plan = { ...tuesdays, recurrence: "FREQ=WEEKLY", excludedDates, plannedUntil: "2027-02-09" }
    expect(daysOf(plan, 8)).toEqual(["01-05", "01-19", "01-26", "02-02", "02-09", "02-16", "03-02", "03-09"])
    const move = { from: at("2027-01-05T18:00"), time: "18:00", timeZone: "UTC" }
    const wednesdays = movePlan(plan, { ...move, days: 1 })
    expect(daysOf(wednesdays, 8)).toEqual(["01-06", "01-20", "01-27", "02-03", "02-10", "02-17", "02-24", "03-10"])
    // Moved back, the last gap is a day earlier, and its own day is still one to leave out.
    const daily = { ...plan, recurrence: "FREQ=DAILY", excludedDates: ["2027-01-08"], plannedUntil: "2027-01-08" }
    expect(daysOf(movePlan(daily, { ...move, from: at("2027-01-06T18:00"), days: -1 }), 5)).toEqual([
      "01-05",
      "01-06",
      "01-09",
      "01-10",
      "01-11"
    ])
    // One that's held on what turns out to be a day to leave out is on the calendar all the same.
    const taken = movePlan({ ...plan, excludedDates: ["2027-02-10"] }, { ...move, days: 1 })
    expect(daysOf(taken, 6).at(-1)).toBe("02-10")
  })

  it("stays as it is when it gives no more days", () => {
    const move = { from: at("2027-03-01T00:00"), days: 1, time: "10:00", timeZone: "UTC" }
    expect(movePlan(tuesdays, move)).toEqual(tuesdays)
  })
})

describe("a rule with another end", () => {
  const now = at("2027-01-13T12:00")
  const end = (typed: string, plan = tuesdays, known: readonly Plan[] = [plan]) => {
    const { added, last, plan: ended } = endPlan(plan, typed, { known, now, horizon: "2027-03-01", most: 10 })
    return { added: added.map(({ date }) => date.slice(5)), last, ...ended }
  }

  it("counts from the start of the series", () => {
    expect(end("FREQ=WEEKLY;COUNT=8")).toMatchObject({ added: ["02-16", "02-23"], last: "2027-02-23" })
    expect(end("FREQ=WEEKLY;COUNT=4")).toMatchObject({ added: [], last: "2027-01-26", plannedUntil: "2027-01-26" })
    expect(end("FREQ=WEEKLY;UNTIL=20270216")).toMatchObject({ added: ["02-16"], last: "2027-02-16" })
  })

  it("can be none, or in the past", () => {
    expect(end("FREQ=WEEKLY")).toMatchObject({
      recurrence: "FREQ=WEEKLY",
      added: ["02-16", "02-23"],
      last: null,
      plannedUntil: "2027-02-23"
    })
    expect(end("FREQ=WEEKLY;COUNT=1")).toMatchObject({ added: [], last: "2027-01-12" })
  })

  it("takes the same days however they're written, and no others", () => {
    const twice = { ...tuesdays, recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=6", plannedUntil: "2027-01-21" }
    expect(end("wkst=su;interval=1;byday=th,tu;freq=weekly;count=7", twice)).toMatchObject({
      recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=7",
      added: ["01-26"]
    })
    expect(end("FREQ=WEEKLY;BYDAY=TU;COUNT=6").last).toBe("2027-02-09")
    for (const other of ["FREQ=WEEKLY;BYDAY=TH", "FREQ=WEEKLY;INTERVAL=2", "FREQ=DAILY", "FREQ=MONTHLY"]) {
      expect(() => end(other)).toThrow("A series keeps its days")
    }
    expect(() => end("FREQ=HOURLY")).toThrow("It needs a `FREQ`")
  })

  it("can be typed with the days from before it moved, or from after", () => {
    const moved = movePlan(tuesdays, { from: now, days: 1, time: "18:00", timeZone: "UTC" })
    const known = [tuesdays, moved]
    expect(end("FREQ=WEEKLY;BYDAY=TU;COUNT=5", moved, known)).toMatchObject({ last: "2027-02-17" })
    expect(end("FREQ=WEEKLY;BYDAY=WE;COUNT=5", moved, known)).toMatchObject({ last: "2027-02-17" })
  })

  it("holds a series to how many dates can be ahead", () => {
    expect(end("FREQ=WEEKLY;COUNT=12").added).toHaveLength(6)
    expect(() => end("FREQ=WEEKLY;COUNT=13")).toThrow("up to 10 dates")
    const long = { ...tuesdays, recurrence: "FREQ=DAILY", startTime: "2024-01-01T18:00", plannedUntil: "2028-01-01" }
    expect(end("FREQ=DAILY;UNTIL=20270115", long)).toMatchObject({ last: "2027-01-15", added: [] })
  })
})

describe("a rule that stops", () => {
  it("ends before the first day it gives from then on", () => {
    expect(stopPlan(tuesdays, at("2027-01-19T18:00"))).toMatchObject({
      recurrence: "FREQ=WEEKLY;UNTIL=20270118",
      plannedUntil: "2027-01-18"
    })
    expect(stopPlan({ ...tuesdays, recurrence: "FREQ=WEEKLY" }, at("2028-01-01T00:00"))).toMatchObject({
      recurrence: "FREQ=WEEKLY;UNTIL=20280103",
      plannedUntil: "2027-02-09"
    })
    expect(stopPlan(tuesdays, at("2027-03-01T00:00"))).toBeNull()
  })

  it("gives no days when it stops before the first one", () => {
    const stopped = stopPlan(tuesdays, at("2027-01-01T00:00"))!
    expect(daysOf(stopped)).toEqual([])
    expect(plannedFrom(stopped, at("2027-01-01T00:00"))).toBeUndefined()
  })

  it("goes by the moment on the day itself", () => {
    expect(plannedFrom(tuesdays, at("2027-01-12T18:00"))?.date).toBe("2027-01-12")
    expect(plannedFrom(tuesdays, at("2027-01-12T18:01"))?.date).toBe("2027-01-19")
  })
})
