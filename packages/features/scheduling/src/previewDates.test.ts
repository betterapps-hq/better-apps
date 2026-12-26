// The dates of something that repeats, before it's saved: they have to be the ones it gets.
import { describe, expect, it } from "vite-plus/test"
import { at, setup, stopTheClock } from "../test/app.js"
import { chance, places, seedsFor, type Chance } from "../test/random.js"
import { SchedulingError } from "./errors.js"
import { addDays, localTimeAt, weekdayOf, weekdays } from "./localTime.js"
import { previewDates, type PreviewDatesInput } from "./previewDates.js"

stopTheClock()

const evenings: PreviewDatesInput = {
  recurrence: "FREQ=WEEKLY;BYDAY=TU,TH",
  startTime: "2027-03-09T18:00",
  timeZone: "America/New_York"
}

/** What a refusal says, and about which field. */
function saidBy(error: unknown) {
  if (!(error instanceof SchedulingError)) {
    throw error
  }
  const { code, message, issues } = error
  return { code, message, issues }
}

const refusalOf = (input: Partial<PreviewDatesInput>) => {
  try {
    previewDates({ ...evenings, ...input })
  } catch (error) {
    return saidBy(error)
  }
  throw new Error("It gave dates.")
}

describe("previewDates", () => {
  it("gives the next dates, at the same local time when the clocks change", () => {
    // They go forward on March 14.
    const dates = [at("2027-03-09T23:00"), at("2027-03-11T23:00"), at("2027-03-16T22:00"), at("2027-03-18T22:00")]
    expect(previewDates({ ...evenings, limit: 4 })).toEqual(dates)
    expect(previewDates({ ...evenings, limit: 4, startTime: dates[0]! })).toEqual(dates)
    expect(previewDates({ ...evenings, limit: 4, startTime: "2027-03-09T18:00:00-05:00" })).toEqual(dates)
    expect(previewDates({ ...evenings, limit: 4, recurrence: " freq=weekly;byday=tu,th " })).toEqual(dates)
  })

  it("gives ten, as many as were asked for, or all there are", () => {
    expect(previewDates(evenings)).toHaveLength(10)
    expect(previewDates({ ...evenings, limit: 25 })).toHaveLength(25)
    expect(previewDates({ ...evenings, limit: 0 })).toEqual([])
    expect(previewDates({ ...evenings, limit: Infinity, recurrence: "FREQ=WEEKLY;UNTIL=20270401" })).toHaveLength(4)
  })

  it("leaves out holidays, and gives as many other dates", () => {
    const excludedDates = ["2027-03-11", "2027-03-17"]
    expect(previewDates({ ...evenings, excludedDates, limit: 2 })).toEqual([
      at("2027-03-09T23:00"),
      at("2027-03-16T22:00")
    ])
    // A `COUNT` counts them too.
    const recurrence = "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=4"
    expect(previewDates({ ...evenings, recurrence, excludedDates })).toHaveLength(3)
  })

  it("says what's wrong, and with which field", () => {
    expect(refusalOf({ recurrence: "FREQ=HOURLY" })).toMatchObject({
      code: "INVALID_INPUT",
      issues: [{ path: ["recurrence"], message: expect.stringContaining("It needs a `FREQ`") as string }]
    })
    expect(refusalOf({ timeZone: "London" }).issues).toMatchObject([{ path: ["timeZone"] }])
    expect(refusalOf({ excludedDates: ["25 December"] }).issues).toMatchObject([{ path: ["excludedDates"] }])
    for (const startTime of ["tomorrow", "2027-02-30T18:00:00Z", new Date(NaN)]) {
      expect(refusalOf({ startTime }).issues).toMatchObject([{ path: ["startTime"] }])
    }
  })
})

/** A rule that starts on a day, or sometimes doesn't, or isn't one. */
function someRule({ pick, isLikely, below }: Chance, first: string): string {
  const own = weekdayOf(first)
  const [, , day] = first.split("-").map(Number)
  const others = [own, pick(weekdays), pick(weekdays)].join(",")
  const days = pick([
    ["FREQ=DAILY"],
    ["FREQ=WEEKLY"],
    ["FREQ=WEEKLY", `BYDAY=${others}`],
    ["FREQ=WEEKLY", `BYDAY=${pick(weekdays)}`],
    ["FREQ=MONTHLY"],
    ["FREQ=MONTHLY", `BYDAY=${Math.ceil(day! / 7)}${own}`],
    ["FREQ=MONTHLY", `BYMONTHDAY=${day},${1 + below(31)}`],
    ["FREQ=MONTHLY", "BYDAY=MO,TU,WE,TH,FR", "BYSETPOS=-1"],
    ["FREQ=YEARLY"],
    ["FREQ=WEEKLY", "BYDAY=2TU"]
  ])
  const end = pick([[], [`COUNT=${1 + below(12)}`], [`UNTIL=${addDays(first, below(80)).replaceAll("-", "")}`]])
  return [...days, ...(isLikely(0.4) ? [`INTERVAL=${1 + below(3)}`] : []), ...end].join(";")
}

/** The moments that `createEvent` and the preview both have to take, and what looks like one and isn't. */
const written = [
  "2027-03-09T18:00",
  "2027-03-09T18:00:00",
  "2027-03-09T18:00:00.000",
  "2028-02-29T18:00",
  "2027-02-29T18:00",
  "2027-02-30T18:00",
  "2027-03-09T24:00",
  "2027-03-09T18:60",
  "2027-03-09T18:00:30",
  "2027-3-9T18:00",
  "2027-03-09T18:00:00Z",
  "2027-03-09T18:00:30.5Z",
  "2027-03-09T18:00:00+05:30",
  "2028-02-29T18:00:00Z",
  "2027-02-29T18:00:00Z",
  "2027-02-30T18:00:00Z",
  "2027-04-31T18:00:00+02:00",
  "2027-13-01T18:00:00Z",
  "2027-03-09T24:00:00Z",
  "2027-03-09T18:60:00Z",
  "2027-03-09T18:00:60Z",
  "2027-03-09T18:00:00+24:00",
  "2027-03-09T18:00Z",
  "2027-03-09T18:00:00z",
  "2027-03-09t18:00:00Z",
  "2027-03-09 18:00:00Z",
  "2027-03-09T18:00:00+0530",
  "2027-03-09T18:00:00+05",
  "2027-03-09T18:00:00+05:3",
  "2027-03-09T18Z",
  "+002027-03-09T18:00:00Z",
  "0020-03-09T18:00:00Z",
  "9500-03-09T18:00:00Z",
  "2027-03-09",
  "20270309T180000Z",
  " 2027-03-09T18:00:00Z",
  "2027-03-09T18:00:00Z ",
  "2027-03-09T18:00:00Z\n",
  "Tue, 09 Mar 2027 18:00:00Z",
  ""
]

describe("a preview", () => {
  it.each(written)("reads %j as saving it does", async (startTime) => {
    const { api, as } = setup()
    const input = { recurrence: "FREQ=DAILY;COUNT=2", startTime, timeZone: "Europe/London" }
    const saved = await api.createEvent({ title: "Epee", ...input }, as("maya")).then(
      ({ event }) => event.startTime,
      ({ code, issues }: SchedulingError) => ({ code, path: issues?.[0]?.path })
    )
    const previewed = () => {
      try {
        return previewDates(input)[0]
      } catch (error) {
        const { code, issues } = saidBy(error)
        return { code, path: issues?.[0]?.path }
      }
    }
    expect(previewed()).toEqual(saved)
  })

  it("has the dates that the series gets, and refuses what can't be saved", { timeout: 120_000 }, async () => {
    const { first, seeds, tooRare } = seedsFor(400)
    const happened: Record<string, number> = {}
    const test = setup({ limits: { daysPlannedAhead: 45 } })
    for (let seed = first; seed < first + seeds; seed += 1) {
      const random = chance(seed)
      const { near, timeZones } = random.pick(places)
      const timeZone = random.pick(timeZones)
      // Within a few days and at these hours, some are skipped when the clocks change.
      const day = addDays(near.slice(0, 10), random.below(5))
      const local = `${day}T${random.pick(["18:00", "01:30", "00:00", "02:15"])}`
      const moment = new Date(`${near}:00Z`).getTime() + random.below(500) * 3_600_000
      const startTime = random.pick([local, new Date(moment), new Date(moment).toISOString()])
      const starts =
        typeof startTime === "string" && startTime === local ? day : localTimeAt(new Date(moment), timeZone)
      const recurrence = someRule(random, starts.slice(0, 10))
      const excludedDates = random.isLikely(0.4)
        ? Array.from({ length: 5 }, () => addDays(starts.slice(0, 10), random.below(30)))
        : undefined
      const input = { recurrence, startTime, timeZone, excludedDates }
      const saved = await test.api
        .createEvent({ title: "Epee", ...input }, test.as("maya"))
        .then(async ({ seriesId }) => {
          const { events } = await test.api.listEvents({ seriesId: seriesId!, limit: 100 }, test.as("maya"))
          return events.map((event) => event.startTime)
        }, saidBy)
      const isEndless = !/COUNT|UNTIL/.test(recurrence)
      const preview = () => {
        try {
          // One without an end has only its first dates on the calendar.
          return previewDates({ ...input, limit: isEndless && Array.isArray(saved) ? saved.length : 100 })
        } catch (error) {
          return saidBy(error)
        }
      }
      expect(preview(), `seed ${seed}: ${JSON.stringify(input)}`).toEqual(saved)
      const kind = isEndless ? "endless" : "ends"
      const what = Array.isArray(saved) ? kind : String(saved.issues?.[0]?.path?.[0])
      happened[what] = (happened[what] ?? 0) + 1
    }
    expect(tooRare(happened, ["endless", "ends", "recurrence", "excludedDates", "startTime"], 0.005)).toEqual([])
  })
})
