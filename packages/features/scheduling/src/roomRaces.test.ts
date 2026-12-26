// What people do at the same moment with one room, with the reads and writes of each mixed up at random.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  adminSeesAll,
  at,
  colleagues,
  everyDay,
  giveHours,
  guest,
  hostedBy,
  openTeam,
  setup,
  stopTheClock,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

const codeOf = (result: PromiseSettledResult<unknown>) =>
  result.status === "fulfilled" ? "ok" : (result.reason as { code?: string }).code

/** Does several things at once, and returns how each went. */
const atOnce = async (calls: readonly (() => Promise<unknown>)[]) =>
  (await Promise.allSettled(calls.map(async (call) => call()))).map(codeOf)

const typed = (name: string | number) => ({ name: `P${name}`, email: `p${name}@client.test` })
const listOf = <Item>(count: number, make: (index: number) => Item) => Array.from({ length: count }, (_, i) => make(i))

/** Plays something a few times, since what's mixed up at random goes another way each time. */
const repeated = (scene: () => Promise<void>) => async () => {
  for (let round = 0; round < Number(process.env["ROUNDS"] ?? 5); round += 1) {
    vi.setSystemTime(at("2027-01-04T08:00"))
    await scene()
  }
}

/** A club with two halls and five people who teach there. */
async function openClub(onQuery: () => void = () => undefined) {
  const test = setup(adminSeesAll, { isShuffled: true, people: colleagues, onQuery }) as TestApp
  await giveHours(
    test,
    colleagues.map(({ id }) => id),
    everyDay(["08:00", "20:00"])
  )
  const addHall = async () => (await test.api.createResource({ orgId: "acme" })).resource.id
  const [hallA, hallB] = [await addHall(), await addHall()]
  const make = async (who: string, time: string, resourceIds: string[], more: object = {}) =>
    test.api.createEvent(
      { title: "Epee", startTime: at(time), durationMinutes: 60, resourceIds, ...more },
      test.as(who)
    )
  const idsIn = async (hall: string) =>
    (await test.api.listEvents({ resourceId: hall, from: at("2027-01-01T00:00"), limit: 100 }, test.as("ada"))).events
  /** Lets everything that was sent arrive, and what that sends. */
  const settle = async () => {
    for (let run = 0; run < 6; run += 1) {
      await test.app.deliverEvents()
    }
    expect(test.errors).toEqual([])
  }
  return { test, api: test.api, ada: test.as("ada"), hallA, hallB, addHall, make, idsIn, settle }
}

describe("at the same moment, in one hall", () => {
  it(
    "only one of many gets it, whatever they do",
    repeated(async () => {
      const { test, api, ada, hallA, hallB, make, idsIn, settle } = await openClub()
      const [first, second] = [
        await openTeam(test, hostedBy("ann", "ben"), { resourceIds: [hallA] }),
        await openTeam(test, hostedBy("cat"), { resourceIds: [hallA, hallB] })
      ]
      const { event } = await make("dan", "2027-01-06T12:00", [hallA])
      const { event: other } = await make("priya", "2027-01-05T10:00", [hallB])
      const { seriesId } = await make("eli", "2027-01-07T10:00", [hallA], { recurrence: "FREQ=WEEKLY;COUNT=3" })
      const startTime = at("2027-01-05T10:00")
      const results = await atOnce([
        ...listOf(3, (i) => async () => api.book({ eventTypeId: first, startTime, ...typed(i) }, guest)),
        async () => api.book({ eventTypeId: second, startTime, ...typed("two") }, guest),
        async () => make("ann", "2027-01-05T09:30", [hallA]),
        async () => make("dan", "2027-01-05T10:15", [hallA], { recurrence: "FREQ=DAILY;COUNT=2" }),
        async () => api.updateEvent({ eventId: event.id, startTime }, ada),
        async () => api.updateEvent({ eventId: other.id, resourceIds: [hallA, hallB] }, ada),
        async () => api.updateSeries({ seriesId: seriesId!, startTime: at("2027-01-05T10:00") }, ada)
      ])
      expect(results.filter((code) => code !== "TAKEN")).toEqual(["ok"])
      await settle()
      const there = (await idsIn(hallA)).filter(({ startTime: start }) => start < at("2027-01-05T12:00"))
      expect(there).toHaveLength(1)
      await checkEverything(test, { all: new Set(), over: new Set() })
    })
  )

  it(
    "each time goes to one of those who want it",
    repeated(async () => {
      const { test, api, hallA, make, idsIn, settle } = await openClub()
      const eventTypeIds = await Promise.all(
        colleagues.map(async ({ id }) => openTeam(test, hostedBy(id), { resourceIds: [hallA], durationMinutes: 60 }))
      )
      // Eight people for each hour of the morning, with any of five hosts.
      const wants = listOf(32, (i) => ({
        eventTypeId: eventTypeIds[i % 5]!,
        startTime: at(`2027-01-05T${String(8 + (i % 4)).padStart(2, "0")}:00`),
        ...typed(i)
      }))
      const results = await atOnce([
        ...wants.map((want) => async () => api.book(want, guest)),
        async () => make("ann", "2027-01-05T12:00", [hallA]),
        async () => make("ben", "2027-01-05T13:00", [hallA])
      ])
      expect(results.filter((code) => code === "ok")).toHaveLength(6)
      expect(new Set(results)).toEqual(new Set(["ok", "TAKEN"]))
      await settle()
      expect((await idsIn(hallA)).map(({ startTime }) => startTime.getUTCHours())).toEqual([8, 9, 10, 11, 12, 13])
      await checkEverything(test)
    })
  )

  it(
    "two can trade places once one has moved, and neither gets both",
    repeated(async () => {
      const { test, api, ada, hallA, hallB, make, settle } = await openClub()
      const one = (await make("ann", "2027-01-05T10:00", [hallA])).event.id
      const two = (await make("ben", "2027-01-05T10:00", [hallB])).event.id
      const results = await atOnce([
        async () => api.updateEvent({ eventId: one, resourceIds: [hallB] }, ada),
        async () => api.updateEvent({ eventId: two, resourceIds: [hallA] }, ada),
        async () => api.updateEvent({ eventId: one, startTime: at("2027-01-05T10:30") }, ada),
        async () => api.cancelEvent({ eventId: two }, ada),
        async () => api.updateEvent({ eventId: two, title: "Foil" }, ada)
      ])
      expect(results.filter((code) => !["ok", "TAKEN", "CONFLICT", "CLOSED"].includes(code!))).toEqual([])
      await settle()
      await checkEverything(test)
    })
  )

  it(
    "a series gets its next dates while someone else takes the hall for them",
    repeated(async () => {
      const { test, api, ada, hallA, make, settle } = await openClub()
      const { seriesId } = await make("ann", "2027-01-05T10:00", [hallA], { recurrence: "FREQ=WEEKLY" })
      const dates = async () => (await api.listEvents({ seriesId: seriesId!, limit: 100 }, ada)).events
      const before = await dates()
      const next = listOf(3, (i) => new Date(before.at(-1)!.startTime.getTime() + (i + 1) * 7 * 86_400_000))
      await test.goTo(at("2027-01-08T12:00"))
      await test.forget()
      vi.setSystemTime(at("2027-01-26T12:00"))
      const results = await atOnce([
        async () => test.app.deliverEvents(),
        async () => test.app.deliverEvents(),
        ...next.map((startTime) => async () => make("ben", "2027-01-05T10:00", [hallA], { startTime })),
        async () => api.updateEvent({ eventId: before[5]!.id, startTime: at("2027-02-09T15:00") }, ada)
      ])
      await settle()
      const added = (await dates()).filter(({ startTime }) => startTime > before.at(-1)!.startTime)
      expect(added.map(({ startTime }) => startTime)).toEqual(next)
      // Each has the hall, unless someone else was there first.
      const taken = results.slice(2, 5).map((code) => code === "ok")
      expect(added.map(({ resourceIds }) => resourceIds.length === 0)).toEqual(taken)
      const missing = (await test.sent("series.extended")).flatMap(
        ({ data }) => (data as { missingResources: { eventId: string }[] }).missingResources
      )
      expect(missing.map(({ eventId }) => eventId).sort()).toEqual(
        added.flatMap(({ id }, index) => (taken[index] ? [id] : [])).sort()
      )
      await checkEverything(test)
    })
  )

  it(
    "nothing is left with a hall that's deleted just then",
    repeated(async () => {
      const { test, api, ada, addHall, make, settle } = await openClub()
      const { event } = await make("ann", "2027-01-06T10:00", [])
      const { seriesId } = await make("ben", "2027-01-07T10:00", [], { recurrence: "FREQ=WEEKLY;COUNT=3" })
      const eventTypeId = await openTeam(test, hostedBy("cat"))
      const uses: ((id: string) => () => Promise<unknown>)[] = [
        (id) => async () => make("dan", "2027-01-05T10:00", [id]),
        (id) => async () => api.updateEvent({ eventId: event.id, resourceIds: [id] }, ada),
        (id) => async () => api.updateSeries({ seriesId: seriesId!, resourceIds: [id] }, ada),
        (id) => async () => api.updateEventType({ eventTypeId, resourceIds: [id] }, ada)
      ]
      for (const use of uses) {
        const hall = await addHall()
        const [used, deleted] = await atOnce([use(hall), async () => api.deleteResource({ resourceId: hall })])
        expect([
          ["ok", "CONFLICT"],
          ["INVALID_INPUT", "ok"]
        ]).toContainEqual([used, deleted])
      }
      await settle()
      await checkEverything(test)
    })
  )

  it(
    "a yes that's just in time keeps the hall, or someone else gets it",
    repeated(async () => {
      let onQuery = () => undefined as void
      const { test, api, ada, hallA, make, settle } = await openClub(() => onQuery())
      const eventTypeId = await openTeam(test, hostedBy("ann"), {
        resourceIds: [hallA],
        requiresConfirmation: true,
        confirmWithin: 60
      })
      const { booking } = await api.book({ eventTypeId, startTime: at("2027-01-05T10:00"), ...typed(1) }, guest)
      const { requestId } = (await api.getBooking({ bookingId: booking.id }, ada)).booking
      vi.setSystemTime(at("2027-01-04T08:59"))
      // The hour is over as soon as this has started.
      const started = new Promise<void>((resolve) => {
        onQuery = () => {
          vi.setSystemTime(at("2027-01-04T09:00"))
          resolve()
        }
      })
      const later = async (call: () => Promise<unknown>) => {
        await started
        return call()
      }
      const [yes, ...others] = await atOnce([
        async () => api.answerRequest({ bookingId: booking.id, requestId: requestId!, status: "confirmed" }, ada),
        async () => later(async () => make("ben", "2027-01-05T10:00", [hallA])),
        async () => later(async () => make("cat", "2027-01-05T10:30", [hallA])),
        async () => later(async () => test.app.deliverEvents())
      ])
      expect(others.slice(0, 2).filter((code) => code === "ok")).toHaveLength(yes === "ok" ? 0 : 1)
      await settle()
      expect((await api.getBooking({ bookingId: booking.id }, ada)).booking.status).toBe(
        yes === "ok" ? "confirmed" : "declined"
      )
      await checkEverything(test)
    })
  )

  it(
    "a request that ran out and a yes to it never both count",
    repeated(async () => {
      const { test, api, ada, hallA, make, settle } = await openClub()
      const eventTypeId = await openTeam(test, hostedBy("ann"), {
        resourceIds: [hallA],
        requiresConfirmation: true,
        confirmWithin: 60
      })
      const { booking } = await api.book({ eventTypeId, startTime: at("2027-01-05T10:00"), ...typed(1) }, guest)
      const { requestId } = (await api.getBooking({ bookingId: booking.id }, ada)).booking
      vi.setSystemTime(at("2027-01-04T09:00"))
      const results = await atOnce([
        async () => make("ben", "2027-01-05T10:00", [hallA]),
        async () => make("cat", "2027-01-05T10:30", [hallA]),
        async () => api.answerRequest({ bookingId: booking.id, requestId: requestId!, status: "confirmed" }, ada),
        async () => test.app.deliverEvents()
      ])
      expect(results.slice(0, 2).filter((code) => code === "ok")).toHaveLength(1)
      await settle()
      expect((await api.getBooking({ bookingId: booking.id }, ada)).booking.status).toBe("declined")
      await checkEverything(test)
    })
  )
})
