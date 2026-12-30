// When rooms are taken or closed, and by what.
import { describe, expect, it } from "vite-plus/test"
import { at, everyDay, guest, hostedBy, limitQueries, openTeam, setup, stopTheClock, visitor } from "../test/app.js"
import type { TestApp } from "../test/app.js"
import { openClub, whyNot } from "../test/club.js"
import type { ListBusyTimesInput } from "./callInputs.js"

stopTheClock()

const tuesday = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }

/** A club, and what its halls have on as text, such as `A taken 10:00-11:00 Epee`. */
async function openHalls(test?: TestApp) {
  const club = await openClub(test)
  const { api, hallA, hallB } = club
  const names = new Map([
    [hallA, "A"],
    [hallB, "B"]
  ])
  const text = (time: Date) => time.toISOString().slice(5, 16).replace("T", " ").replace("01-05 ", "")
  const read = async (input: Partial<ListBusyTimesInput> = {}, as: object = club.maya) => {
    const { busyTimes, cursor } = await api.listBusyTimes({ resourceIds: [hallA, hallB], ...tuesday, ...input }, as)
    const lines = busyTimes.map(({ resourceId, reason, startTime, endTime, title }) =>
      [names.get(resourceId), reason, `${text(startTime)}-${text(endTime)}`, title].filter(Boolean).join(" ")
    )
    return { lines, busyTimes, cursor }
  }
  return { ...club, read, linesOf: async (...args: Parameters<typeof read>) => (await read(...args)).lines }
}

describe("listBusyTimes", () => {
  it("says when each room is taken and by what, and when it's closed", async () => {
    const { make, hallA, hallB, addHall, read, linesOf } = await openHalls()
    const { event } = await make("2027-01-05T10:00", [hallA])
    const { event: camp } = await make("2027-01-05T12:00", [hallA, hallB], {
      title: "Camp",
      recurrence: "FREQ=WEEKLY;COUNT=2"
    })
    const { busyTimes, lines, cursor } = await read()
    expect(lines).toEqual([
      "A closed 00:00-08:00",
      "B closed 00:00-08:00",
      "A taken 10:00-11:00 Epee",
      "A taken 12:00-13:00 Camp",
      "B taken 12:00-13:00 Camp",
      "A closed 22:00-01-06 00:00",
      "B closed 22:00-01-06 00:00"
    ])
    expect(cursor).toBeNull()
    expect(busyTimes[0]).toMatchObject({ eventId: null, title: null })
    expect(busyTimes[2]).toMatchObject({ resourceId: hallA, eventId: event.id })
    expect(busyTimes[4]).toMatchObject({ resourceId: hallB, eventId: camp.id })
    expect(
      await linesOf({ resourceIds: [hallB, hallB], from: at("2027-01-05T08:00"), to: at("2027-01-05T22:00") })
    ).toEqual(["B taken 12:00-13:00 Camp"])
    const always = await addHall({ scheduleId: null })
    expect(await linesOf({ resourceIds: [always] })).toEqual([])
  })

  it("has the whole of an event that's only partly in that time, and only that part of when it's closed", async () => {
    const { make, hallA, linesOf } = await openHalls()
    await make("2027-01-05T10:00", [hallA], { durationMinutes: 180 })
    const during = async (from: string, to: string) =>
      linesOf({ resourceIds: [hallA], from: at(`2027-01-05T${from}`), to: at(`2027-01-05T${to}`) })
    expect(await during("11:00", "12:00")).toEqual(["A taken 10:00-13:00 Epee"])
    expect(await during("13:00", "14:00")).toEqual([])
    expect(await during("09:00", "10:00")).toEqual([])
    expect(await during("03:00", "05:00")).toEqual(["A closed 03:00-05:00"])
    expect(await during("07:00", "10:30")).toEqual(["A closed 07:00-08:00", "A taken 10:00-13:00 Epee"])
  })

  it("has both when a host goes over the hours, and a request that waits, until it runs out", async () => {
    const { test, api, hallA, make, linesOf } = await openHalls()
    await make("2027-01-05T21:30", [hallA], { allowConflicts: true })
    const eventTypeId = await openTeam(test, hostedBy("maya"), {
      resourceIds: [hallA],
      requiresConfirmation: true,
      confirmWithin: 60
    })
    await api.book({ eventTypeId, startTime: at("2027-01-05T10:00"), ...visitor }, guest)
    const evening = { from: at("2027-01-05T09:00"), to: at("2027-01-05T23:00"), resourceIds: [hallA] }
    const overHours = ["A taken 21:30-22:30 Epee", "A closed 22:00-23:00"]
    expect(await linesOf(evening)).toEqual(["A taken 10:00-11:00 Demo", ...overHours])
    await test.goTo(new Date(Date.now() + 2 * 3_600_000))
    expect(await linesOf(evening)).toEqual(overHours)
  })

  it("doesn't say what someone can't see, only that it's taken", async () => {
    const club = await openHalls(setup({ canView: () => false }) as TestApp)
    const { test, make, hallA, theo, maya, read } = club
    await make("2027-01-05T10:00", [hallA], { isPublic: true, isLocationPublic: true })
    await make("2027-01-05T12:00", [hallA], { title: "Secret", recurrence: "FREQ=DAILY;COUNT=2" })
    const open = { resourceIds: [hallA], from: at("2027-01-05T08:00"), to: at("2027-01-05T22:00") }
    const { lines, busyTimes } = await read(open, theo)
    expect(lines).toEqual(["A taken 10:00-11:00 Epee", "A taken 12:00-13:00"])
    expect(busyTimes[1]).toMatchObject({ eventId: null, title: null })
    const all = ["A taken 10:00-11:00 Epee", "A taken 12:00-13:00 Secret"]
    expect([(await read(open, maya)).lines, (await read(open, {})).lines]).toEqual([all, all])
    expect(test.errors).toEqual([])
  })

  it("doesn't tell someone where an event is that keeps its location from them", async () => {
    const { test, api, make, hallA, hallB, theo, maya, read } = await openHalls()
    const { event } = await make("2027-01-05T10:00", [hallA])
    const open = { from: at("2027-01-05T08:00"), to: at("2027-01-05T22:00") }
    const seen = await api.getEvent({ eventId: event.id }, theo)
    expect(seen.event).toMatchObject({ title: "Epee", location: null, resourceIds: [] })
    const { busyTimes } = await read(open, theo)
    expect(busyTimes).toMatchObject([{ resourceId: hallA, reason: "taken", eventId: null, title: null }])
    expect((await read(open, maya)).lines).toEqual(["A taken 10:00-11:00 Epee"])

    await api.book({ eventId: event.id }, theo)
    expect((await read({ ...open, resourceIds: [hallB, hallA] }, theo)).lines).toEqual(["A taken 10:00-11:00 Epee"])
    expect(test.errors).toEqual([])
  })

  it("says no more to someone who takes the room anyway", async () => {
    const { make, hallA, theo, maya } = await openHalls()
    const { event } = await make("2027-01-05T10:00", [hallA])
    const over = { allowConflicts: true, title: "Sabre", hosts: hostedBy("theo") }
    const time = { startTime: at("2027-01-05T10:00"), endTime: at("2027-01-05T11:00") }
    const { event: mine, overlaps } = await make("2027-01-05T10:00", [hallA], over, theo)
    expect(overlaps).toEqual([
      { ...time, userId: null, resourceId: hallA, eventId: null, title: null, forEventId: mine.id }
    ])
    // Whoever is in it knows where it is. Maya isn't in Theo's.
    const { overlaps: all } = await make("2027-01-05T10:30", [hallA], { allowConflicts: true }, maya)
    expect(all.filter(({ resourceId }) => resourceId !== null).map(({ title }) => title)).toEqual(
      expect.arrayContaining(["Epee", null])
    )
    expect(all).toContainEqual(expect.objectContaining({ resourceId: hallA, eventId: event.id }))
  })

  it("is for the members of the rooms' organization, and the app's server", async () => {
    const { test, addHall, hallA, read } = await openHalls()
    const theirs = await addHall({ orgId: "globex", scheduleId: null })
    const ask = async (input: Partial<ListBusyTimesInput>, as?: object) => whyNot(read(input, as))
    const refused = async (...args: Parameters<typeof ask>) => (await ask(...args))?.code
    expect(await refused({ resourceIds: [hallA] }, guest)).toBe("UNAUTHENTICATED")
    expect(await refused({ resourceIds: [hallA] }, test.as("sam"))).toBe("FORBIDDEN")
    expect(await refused({ resourceIds: [hallA] }, test.as("gus"))).toBe("INVALID_INPUT")
    expect(await refused({ resourceIds: [hallA, theirs] })).toBe("INVALID_INPUT")
    expect(await refused({ resourceIds: [hallA, theirs] }, {})).toBeUndefined()
    expect(await ask({ resourceIds: [] })).toMatchObject({ code: "INVALID_INPUT", paths: [["resourceIds"]] })
    expect(await ask({ to: tuesday.from })).toMatchObject({ code: "INVALID_INPUT", paths: [["to"]] })
    expect(await ask({ cursor: "nonsense" })).toMatchObject({ code: "INVALID_INPUT", paths: [["cursor"]] })
  })

  it("comes in pages when it's long, with each event on one of them", async () => {
    // A page has ten rooms for two days, so two rooms for ten.
    const { make, hallA, read, addHall, openLocation } = await openHalls(
      setup({ limits: { daysPerSearch: 2 } }) as TestApp
    )
    const always = await addHall({ scheduleId: await openLocation({ hours: everyDay(["00:00", "24:00"]) }) })
    const starts = ["2027-01-05T10:00", "2027-01-14T23:30", "2027-01-15T10:00", "2027-01-31T10:00"]
    for (const time of starts) {
      await make(time, [always])
    }
    const asked = { resourceIds: [always, hallA], from: at("2027-01-05T00:00"), to: at("2027-02-01T00:00") }
    const pages: string[][] = []
    let cursor: string | null | undefined
    do {
      const page = await read({ ...asked, ...(cursor ? { cursor } : {}) })
      pages.push(
        page.busyTimes
          .filter(({ reason }) => reason === "taken")
          .map(({ startTime }) => startTime.toISOString().slice(0, 16))
      )
      ;({ cursor } = page)
    } while (cursor)
    expect(pages).toEqual([starts.slice(0, 2), starts.slice(2, 3), starts.slice(3)])
  })

  it.each([
    { where: "is public", isLocationPublic: true, most: 7 },
    // Whether someone can know it takes the hosts, their own place, and the app's rule for managers.
    { where: "is hidden", isLocationPublic: false, most: 13 }
  ])("takes as few queries for a hundred rooms as for one when the location $where", async (each) => {
    const { isLocationPublic, most } = each
    const { test, api, maya, addHall, make, hallA } = await openHalls()
    const halls = [hallA, ...(await Promise.all(Array.from({ length: 99 }, async () => addHall())))]
    const more = { allowConflicts: true, isLocationPublic }
    await Promise.all(halls.slice(0, 5).map(async (hall) => make("2027-01-05T10:00", [hall], more)))
    const counted = limitQueries(test.database)
    const ask = async (resourceIds: string[]) =>
      counted(async () => api.listBusyTimes({ resourceIds, ...tuesday }, maya))
    const one = await ask([hallA])
    const all = await ask(halls)
    expect(all.result.busyTimes.filter(({ reason }) => reason === "taken")).toHaveLength(5)
    // The links between the events and more than one room are the only thing more to read.
    expect(all.queries - one.queries).toBeLessThanOrEqual(1)
    expect(all.queries).toBeLessThanOrEqual(most)
  })
})
