// Another room than the series' own on some of its dates, saved together with the series.
import { describe, expect, it } from "vite-plus/test"
import { at, limitQueries, stopTheClock } from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { openClub, whyNot } from "../test/club.js"
import type { CreateEventInput, UpdateSeriesInput } from "./callInputs.js"

stopTheClock()

const notOn = (day: string) => ({
  code: "INVALID_INPUT",
  message: `This series has no date on ${day}.`,
  paths: [["resourcesByDate"]]
})

/** A club where Epee is on Tuesdays at ten for four weeks, in Hall A, with what a test says about some dates. */
async function openEpee(picked: (halls: { hallA: string; hallB: string }) => Partial<CreateEventInput> = () => ({})) {
  const club = await openClub()
  const { test, api, maya, hallA, hallB, make } = club
  const create = async (more: Partial<CreateEventInput>) =>
    make("2027-01-05T10:00", [hallA], { recurrence: "FREQ=WEEKLY;COUNT=4", ...more })
  const seriesId = (await create(picked(club))).seriesId!
  const dates = async () => (await api.listEvents({ seriesId, limit: 100, from: at("2027-01-01T00:00") }, maya)).events
  const names = new Map([
    [hallA, "A"],
    [hallB, "B"]
  ])
  return {
    ...club,
    create,
    seriesId,
    dates,
    ids: (await dates()).map(({ id }) => id),
    /** Each date with its halls, such as `01-05 A`. */
    halls: async () =>
      (await dates()).map(({ startTime, resourceIds }) =>
        [startTime.toISOString().slice(5, 10), ...resourceIds.map((id) => names.get(id) ?? "?")].join(" ")
      ),
    update: async (input: Omit<UpdateSeriesInput<object>, "seriesId">) =>
      api.updateSeries({ seriesId, ...input }, maya),
    /** What the last change to the series said about each date's halls. */
    told: async () => {
      const data = (await test.sent("series.updated")).at(-1)?.data as {
        changed: string[]
        events: { id: string; changed: string[]; resourceIds: string[]; previousResourceIds: string[] | null }[]
      }
      return data
    }
  }
}

describe("a new series with another room on some dates", () => {
  it("has each date where it's wanted, all at once", async () => {
    const { test, api, maya, seriesId, hallA, hallB, halls, free } = await openEpee(({ hallB: other }) => ({
      resourcesByDate: [
        { date: "2027-01-12", resourceIds: [other] },
        { date: "2027-01-26", resourceIds: [] }
      ]
    }))
    expect(await halls()).toEqual(["01-05 A", "01-12 B", "01-19 A", "01-26"])
    expect((await api.getSeries({ seriesId }, maya)).series.resourceIds).toEqual([hallA])
    expect(await free([hallA], "2027-01-12")).toEqual(["08:00-22:00"])
    expect(await free([hallB], "2027-01-12")).toEqual(["08:00-10:00", "11:00-22:00"])
    // Nobody hears that a date moved, since it was never anywhere else.
    expect((await test.sent()).map(({ type }) => type)).not.toContain("event.updated")
    await checkEverything(test)
  })

  it("is refused as a whole when one of them is taken, with the date and the room", async () => {
    const { api, maya, theo, hallB, create, make } = await openEpee()
    await make("2027-02-09T10:30", [hallB], {}, theo)
    const later = {
      startTime: at("2027-02-02T10:00"),
      resourcesByDate: [{ date: "2027-02-09", resourceIds: [hallB] }]
    }
    expect(await whyNot(create(later))).toMatchObject({
      code: "TAKEN",
      paths: [["2027-02-09T10:00:00.000Z", hallB]],
      reasons: ["taken"]
    })
    expect((await api.listSeries({}, maya)).series).toHaveLength(1)
    const { overlaps } = await create({ ...later, allowConflicts: true })
    expect(overlaps).toMatchObject([{ resourceId: hallB, userId: null }])
  })

  it("goes by the days that it has where it is", async () => {
    const { api, maya, hallB, create } = await openEpee()
    const inTokyo = {
      startTime: "2027-02-02T07:00",
      timeZone: "Asia/Tokyo",
      excludedDates: ["2027-02-16"],
      resourceIds: []
    }
    const { seriesId } = await create({ ...inTokyo, resourcesByDate: [{ date: "2027-02-09", resourceIds: [] }] })
    const { events } = await api.listEvents({ seriesId: seriesId! }, maya)
    // The ninth in Tokyo is still the eighth in London.
    expect(events[1]?.startTime).toEqual(at("2027-02-08T22:00"))
    const on = async (date: string) => whyNot(create({ ...inTokyo, resourcesByDate: [{ date, resourceIds: [hallB] }] }))
    expect(await on("2027-02-08")).toMatchObject(notOn("2027-02-08"))
    expect(await on("2027-02-16")).toMatchObject(notOn("2027-02-16"))
  })

  it("refuses what can't be", async () => {
    const { addHall, hallB, create } = await openEpee()
    const theirs = await addHall({ orgId: "globex", scheduleId: null })
    const inB = { date: "2027-01-12", resourceIds: [hallB] }
    const refused = async (input: object) => whyNot(create(input))
    const isWrong = { code: "INVALID_INPUT", paths: [["resourcesByDate"]] }
    expect(await refused({ resourcesByDate: [inB, inB] })).toMatchObject(isWrong)
    expect(await refused({ recurrence: undefined, resourcesByDate: [inB] })).toMatchObject(isWrong)
    expect(await refused({ resourcesByDate: [{ ...inB, resourceIds: [theirs] }] })).toMatchObject({
      ...isWrong,
      message: "That isn't a resource of this organization."
    })
    expect(await refused({ resourcesByDate: [{ ...inB, date: "12 January" }] })).toMatchObject({
      paths: [["resourcesByDate", 0, "date"]]
    })
  })
})

describe("changing a series with another room on some dates", () => {
  it("moves those dates only, and says which", async () => {
    const { test, ids, hallA, hallB, halls, update, told } = await openEpee()
    await update({ resourcesByDate: [{ date: "2027-01-19", resourceIds: [hallB] }] })
    expect(await halls()).toEqual(["01-05 A", "01-12 A", "01-19 B", "01-26 A"])
    expect(await told()).toMatchObject({
      changed: ["resourceIds"],
      // The series still has its own.
      previousResourceIds: null,
      events: [{ id: ids[2], changed: ["resourceIds"], resourceIds: [hallB], previousResourceIds: [hallA] }]
    })
    await checkEverything(test)
  })

  it("moves all of it to one room, and some dates to another", async () => {
    const { test, addHall, theo, ids, hallA, hallB, make, halls, update, told } = await openEpee()
    const hallC = await addHall()
    await make("2027-01-12T10:00", [hallB], {}, theo)
    const refused = await whyNot(update({ resourceIds: [hallB] }))
    expect(refused).toMatchObject({ code: "TAKEN", paths: [[ids[1], hallB]] })
    await update({ resourceIds: [hallB], resourcesByDate: [{ date: "2027-01-12", resourceIds: [hallC] }] })
    expect(await halls()).toEqual(["01-05 B", "01-12 ?", "01-19 B", "01-26 B"])
    const { events } = await told()
    expect(events.map(({ resourceIds, previousResourceIds }) => [resourceIds, previousResourceIds])).toEqual([
      [[hallB], [hallA]],
      [[hallC], [hallA]],
      [[hallB], [hallA]],
      [[hallB], [hallA]]
    ])
    await checkEverything(test)
  })

  it("leaves a date where someone put it, until it's back with the others", async () => {
    const { test, hallA, hallB, halls, update } = await openEpee(({ hallB: other }) => ({
      resourcesByDate: [{ date: "2027-01-12", resourceIds: [other] }]
    }))
    await update({ resourceIds: [] })
    expect(await halls()).toEqual(["01-05", "01-12 B", "01-19", "01-26"])
    await update({ resourceIds: [hallA], resourcesByDate: [{ date: "2027-01-12", resourceIds: [hallA] }] })
    await update({ resourceIds: [hallB] })
    expect(await halls()).toEqual(["01-05 B", "01-12 B", "01-19 B", "01-26 B"])
    await checkEverything(test)
  })

  it("goes by the days that its dates have after the change, also for the new ones", async () => {
    const { test, ids, api, maya, hallB, halls, update } = await openEpee()
    // The second one is on a Friday that week.
    await api.updateEvent({ eventId: ids[1]!, startTime: at("2027-01-15T10:00") }, maya)
    const wednesdays = { startTime: at("2027-01-06T10:00"), recurrence: "FREQ=WEEKLY;COUNT=5" }
    const inB = (...days: string[]) => days.map((date) => ({ date, resourceIds: [hallB] }))
    expect(await whyNot(update({ ...wednesdays, resourcesByDate: inB("2027-01-19") }))).toMatchObject(
      notOn("2027-01-19")
    )
    expect(await whyNot(update({ ...wednesdays, resourcesByDate: inB("2027-01-15") }))).toMatchObject(
      notOn("2027-01-15")
    )
    await update({ ...wednesdays, resourcesByDate: inB("2027-01-13", "2027-01-20", "2027-02-03") })
    expect(await halls()).toEqual(["01-06 A", "01-15 B", "01-20 B", "01-27 A", "02-03 B"])
    await checkEverything(test)
  })

  it("only reaches the dates that the change does", async () => {
    const { test, ids, addHall, hallB, halls, update, api, maya } = await openEpee()
    const inB = (date: string) => ({ resourcesByDate: [{ date, resourceIds: [hallB] }] })
    expect(await whyNot(update({ fromEventId: ids[2]!, ...inB("2027-01-12") }))).toMatchObject(notOn("2027-01-12"))
    // This ends it before that one.
    const shorter = { recurrence: "FREQ=WEEKLY;COUNT=3", ...inB("2027-01-26") }
    expect(await whyNot(update(shorter))).toMatchObject(notOn("2027-01-26"))
    await test.goTo(at("2027-01-06T10:00"))
    expect(await whyNot(update(inB("2027-01-05")))).toMatchObject(notOn("2027-01-05"))
    // One that's cancelled keeps its place in the series, and nobody can give it a room of someone else's.
    await api.cancelEvent({ eventId: ids[3]! }, maya)
    const theirs = await addHall({ orgId: "globex", scheduleId: null })
    const inTheirs = { resourcesByDate: [{ date: "2027-01-26", resourceIds: [theirs] }] }
    expect((await whyNot(update(inTheirs)))?.code).toBe("INVALID_INPUT")
    expect(await halls()).toEqual(["01-05 A", "01-12 A", "01-19 A"])
    await checkEverything(test)
  })

  it("takes few queries for a year of dates that each have their own", async () => {
    const { test, api, maya, hallA, hallB, create } = await openEpee()
    const days = Array.from({ length: 365 }, (_, index) =>
      new Date(at("2027-02-01T12:00").getTime() + index * 86_400_000).toISOString().slice(0, 10)
    )
    const counted = limitQueries(test.database)
    const inHalls = (first: string, second: string) =>
      days.map((date, index) => ({ date, resourceIds: [index % 2 === 0 ? first : second] }))
    const { result, queries } = await counted(async () =>
      create({
        startTime: at("2027-02-01T12:00"),
        recurrence: "FREQ=DAILY;COUNT=365",
        resourcesByDate: inHalls(hallA, hallB)
      })
    )
    const swapped = { seriesId: result.seriesId!, resourcesByDate: inHalls(hallB, hallA) }
    const swap = await counted(async () => api.updateSeries(swapped, maya))
    expect(swap.result.overlaps).toEqual([])
    expect(Math.max(queries, swap.queries)).toBeLessThanOrEqual(30)
    expect(test.errors).toEqual([])
  })
})
