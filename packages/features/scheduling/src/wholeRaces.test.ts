// What people do at the same moment to a series that's booked as a whole, with the reads and writes of each mixed up at
// random.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, guest, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything, tables } from "../test/check.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Joined = Awaited<ReturnType<TestApp["api"]["book"]>>

const codeOf = (result: PromiseSettledResult<unknown>) =>
  result.status === "fulfilled" ? "ok" : (result.reason as { code?: string }).code

/** Does several things at once, and returns how each went. */
const atOnce = async (calls: readonly (() => Promise<unknown>)[]) =>
  (await Promise.allSettled(calls.map(async (call) => call()))).map(codeOf)

const typed = (name: string | number) => ({ name: `P${name}`, email: `p${name}@client.test` })
const listOf = <Item>(count: number, make: (index: number) => Item) => Array.from({ length: count }, (_, i) => make(i))
const count = (codes: readonly (string | undefined)[], wanted: string) => codes.filter((code) => code === wanted).length

/** Plays something a few times, since what's mixed up at random goes another way each time. */
const repeated = (scene: (round: number) => Promise<void>) => async () => {
  for (let round = 0; round < Number(process.env["ROUNDS"] ?? 4); round += 1) {
    await scene(round)
  }
}

/** A course on Tuesdays at 18:00, 6 times. A big change reaches 4 rows at a time when `isInParts`. */
async function open(settings: Partial<NewEvent> = {}, { isInParts = false } = {}) {
  vi.setSystemTime(at("2027-01-04T08:00"))
  const test = setup(isInParts ? { limits: { rowsPerChange: 4 } } : {}, { isShuffled: true })
  const maya = test.as("maya")
  const { seriesId } = await test.api.createEvent(
    {
      title: "Epee",
      startTime: at("2027-01-05T18:00"),
      durationMinutes: 60,
      timeZone: "UTC",
      recurrence: "FREQ=WEEKLY;COUNT=6",
      bookedAsWhole: true,
      isPublic: true,
      capacity: 40,
      ...settings
    },
    maya
  )
  const ref = { seriesId: seriesId! }
  /** Lets everything that was sent arrive, and what that sends. */
  const settle = async () => {
    for (let run = 0; run < 25; run += 1) {
      await test.app.deliverEvents()
    }
    expect(test.errors).toEqual([])
  }
  const dates = async () =>
    (await test.api.listEvents({ ...ref, limit: 100, status: ["scheduled", "cancelled"] }, maya)).events
  const join = async (name: string | number) => test.api.book({ ...ref, ...typed(name) }, guest)
  const leave = async ({ booking, key }: Joined) => test.api.cancelBooking({ bookingId: booking.id, key: key! }, guest)
  const members = async () => (await tables(test)).bookings.filter(({ seriesId: id }) => id === ref.seriesId)
  /** How many dates everyone who's in it has a place on. */
  const datesEach = async () => {
    const rows = (await tables(test)).places.filter(({ role, status }) => role === "attendee" && status === "confirmed")
    return (await members())
      .filter(({ status }) => status === "confirmed")
      .map(({ id }) => rows.filter(({ bookingId }) => bookingId === id).length)
  }
  /** Nothing goes wrong, whatever came first. */
  const check = async () => {
    const all = new Set((await tables(test)).events.map(({ id }) => id))
    await checkEverything(test, { all, over: all, crowded: new Set() })
  }
  await settle()
  return { test, maya, ref, settle, dates, join, leave, members, datesEach, check }
}

describe("at the same moment, in a series that's booked as a whole", () => {
  it(
    "the last seats go to as many people as there are seats, and to someone once",
    repeated(async () => {
      const { test, ref, settle, join, datesEach, check } = await open({ capacity: 5 })
      const asTheo = async () => test.api.book(ref, test.as("theo"))
      const results = await atOnce([...listOf(8, (i) => async () => join(i)), asTheo, asTheo, asTheo])
      expect(new Set(results)).toEqual(new Set(["ok", "FULL"]))
      await settle()
      expect(await datesEach()).toEqual(listOf(5, () => 6))
      await check()
    })
  )

  it(
    "a seat that someone gives up goes to one of those who want it",
    repeated(async () => {
      const { settle, join, leave, datesEach, check } = await open({ capacity: 2 })
      const [first] = await Promise.all([join("a"), join("b")])
      const [left, ...others] = await atOnce([async () => leave(first), ...listOf(4, (i) => async () => join(i))])
      expect(left).toBe("ok")
      expect(count(others, "ok")).toBeLessThanOrEqual(1)
      expect(count(others, "ok") + count(others, "FULL")).toBe(4)
      await settle()
      expect(await datesEach()).toEqual(listOf(1 + count(others, "ok"), () => 6))
      await check()
    })
  )

  it(
    "gets more dates while people sign up and leave, a part at a time",
    repeated(async (round) => {
      const { test, maya, ref, settle, join, leave, datesEach, check } = await open({}, { isInParts: round % 2 === 1 })
      const early = await Promise.all(listOf(5, async (i) => join(`early${i}`)))
      const results = await atOnce([
        async () => test.api.updateSeries({ ...ref, recurrence: "FREQ=WEEKLY;COUNT=9" }, maya),
        ...listOf(4, (i) => async () => join(i)),
        ...early.slice(0, 2).map((one) => async () => leave(one)),
        async () => test.app.deliverEvents()
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      // More come and go while the others still get their new dates.
      const later = await atOnce([
        async () => test.app.deliverEvents(),
        ...listOf(3, (i) => async () => join(`later${i}`)),
        async () => leave(early[2]!),
        async () => test.app.deliverEvents()
      ])
      expect(new Set(later)).toEqual(new Set(["ok"]))
      await settle()
      expect(await datesEach()).toEqual(listOf(5 - 3 + 4 + 3, () => 9))
      await check()
    })
  )

  it(
    "goes on by itself while someone signs up",
    repeated(async (round) => {
      const settings = { recurrence: "FREQ=WEEKLY", closesAt: at("2027-06-01T12:00") }
      const { test, settle, join, dates, members, check } = await open(settings, { isInParts: round % 2 === 1 })
      await Promise.all(listOf(3, async (i) => join(`early${i}`)))
      await test.goTo(at("2027-01-27T12:00"))
      const results = await atOnce([
        async () => test.app.deliverEvents(),
        async () => join("a"),
        async () => join("b"),
        async () => test.app.deliverEvents()
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      const ahead = (await dates()).filter(({ startTime }) => startTime > new Date()).map(({ id }) => id)
      const places = (await tables(test)).places.filter(({ role }) => role === "attendee")
      for (const { id } of await members()) {
        const theirs = places.filter(({ bookingId }) => bookingId === id).map(({ eventId }) => eventId)
        expect(ahead.filter((eventId) => !theirs.includes(eventId))).toEqual([])
      }
      await check()
    })
  )

  it(
    "it's cancelled while people sign up, leave and wait for a yes",
    repeated(async (round) => {
      const settings = { requiresConfirmation: round % 2 === 0 }
      const { test, maya, ref, settle, join, leave, members, check } = await open(settings, { isInParts: round > 1 })
      const early = await Promise.all(listOf(4, async (i) => join(`early${i}`)))
      const { id: bookingId, requestId } = early[0]!.booking
      const [cancelled, ...others] = await atOnce([
        async () => test.api.cancelSeries(ref, maya),
        ...listOf(4, (i) => async () => join(i)),
        async () => leave(early[1]!),
        async () => test.api.answerRequest({ bookingId, requestId: requestId ?? "none", status: "confirmed" }, maya)
      ])
      expect(cancelled).toBe("ok")
      expect(others.filter((code) => !["ok", "CONFLICT", "CLOSED", "NOT_FOUND"].includes(code ?? ""))).toEqual([])
      await settle()
      // Nobody waits for something that's off, and everyone hears once.
      expect((await members()).filter(({ status }) => status === "pending")).toEqual([])
      const told = (await test.sent("series.cancelled")).flatMap(
        ({ data }) => (data as { people: { bookingId: string }[] }).people
      )
      expect(new Set(told.map((person) => person.bookingId)).size).toBe(told.length)
      await check()
    })
  )

  it(
    "a request is answered twice while whoever asked leaves",
    repeated(async () => {
      const { test, maya, settle, join, leave, members, check } = await open({ requiresConfirmation: true })
      const asked = await join("a")
      const answer = (status: "confirmed" | "declined") => async () =>
        test.api.answerRequest({ bookingId: asked.booking.id, requestId: asked.booking.requestId!, status }, maya)
      const results = await atOnce([answer("confirmed"), answer("declined"), async () => leave(asked)])
      expect(count(results, "ok")).toBeGreaterThan(0)
      expect(results.filter((code) => !["ok", "CONFLICT", "CLOSED"].includes(code ?? ""))).toEqual([])
      await settle()
      expect(["declined", "cancelled"]).toContain((await members())[0]!.status)
      await check()
    })
  )

  it(
    "someone invited says yes twice, with the last seat wanted by others",
    repeated(async () => {
      const { test, maya, ref, settle, join, members, datesEach, check } = await open({ capacity: 1 })
      const { bookings } = await test.api.inviteToSeries({ ...ref, people: [{ userId: "theo" }] }, maya)
      const bookingId = bookings[0]!.id
      const yes = async () => test.api.answerInvitation({ bookingId, answer: "yes" }, test.as("theo"))
      const results = await atOnce([
        yes,
        async () => test.api.book(ref, test.as("theo")),
        ...listOf(3, (i) => async () => join(i))
      ])
      expect(results.filter((code) => !["ok", "FULL"].includes(code ?? ""))).toEqual([])
      await settle()
      expect(await datesEach()).toEqual([6])
      expect((await members()).filter(({ userId }) => userId === "theo")).toHaveLength(1)
      await check()
    })
  )

  it(
    "people are added twice at once, while they sign up themselves",
    repeated(async () => {
      const { test, maya, ref, settle, members, datesEach, check } = await open()
      const people = ["theo", "priya"].map((userId) => ({ userId }))
      const add = async () => test.api.addSeriesAttendees({ ...ref, people }, maya)
      const results = await atOnce([add, add, async () => test.api.book(ref, test.as("theo"))])
      expect(results).toEqual(["ok", "ok", "ok"])
      await settle()
      expect((await members()).map(({ userId }) => userId).sort()).toEqual(["priya", "theo"])
      expect(await datesEach()).toEqual([6, 6])
      await check()
    })
  )

  it(
    "everyone has the new time when it moves while they sign up, and one date is off",
    repeated(async (round) => {
      const { test, maya, ref, dates, settle, join, datesEach, check } = await open({}, { isInParts: round % 2 === 1 })
      await Promise.all(listOf(3, async (i) => join(`early${i}`)))
      const [, second] = await dates()
      const results = await atOnce([
        async () => test.api.updateSeries({ ...ref, startTime: at("2027-01-06T19:00") }, maya),
        async () => test.api.cancelEvent({ eventId: second!.id }, maya),
        ...listOf(4, (i) => async () => join(i))
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      expect((await dates()).filter(({ status }) => status === "cancelled").map(({ id }) => id)).toEqual([second!.id])
      expect(await datesEach()).toEqual(listOf(7, () => 6))
      await check()
    })
  )

  it(
    "everyone is busy until its end when a date gets longer while they sign up",
    repeated(async () => {
      const { test, maya, settle, dates, join, datesEach, check } = await open()
      const [first, second] = await dates()
      const results = await atOnce([
        ...listOf(3, (i) => async () => join(i)),
        async () => test.api.updateEvent({ eventId: first!.id, durationMinutes: 90 }, maya),
        async () => test.api.updateEvent({ eventId: second!.id, durationMinutes: 45 }, maya),
        ...listOf(3, (i) => async () => join(`later${i}`))
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      expect(await datesEach()).toEqual(listOf(6, () => 6))
      await check()
    })
  )

  it("it's right after a rush of everything there is to do", { timeout: 240_000 }, async () => {
    const settings = { recurrence: "FREQ=WEEKLY", capacity: 9, closesAt: at("2028-01-01T12:00") }
    const { test, ref, dates, settle, join, leave, members, check } = await open(settings, { isInParts: true })
    const ada = test.as("ada")
    const pick = <Item>(items: readonly Item[]) => items[Math.floor(Math.random() * items.length)]!
    const wanted = new Set(["ok", "FULL", "CONFLICT", "CLOSED", "NOT_FOUND"])
    const booked: Joined[] = []
    let people = 0
    for (let round = 0; round < 6; round += 1) {
      const near = (await dates()).filter(({ startTime }) => startTime > new Date()).slice(0, 5)
      const mine = () => {
        const { booking, key } = pick(booked)
        return { bookingId: booking.id, key: key! }
      }
      const results = await atOnce([
        ...listOf(4, () => async () => {
          booked.push(await join((people += 1)))
        }),
        async () => booked.length > 0 && leave(pick(booked)),
        async () =>
          booked.length > 0 && test.api.answerBookingEvent({ ...mine(), eventId: pick(near).id, answer: "no" }, guest),
        async () => test.api.addSeriesAttendees({ ...ref, people: [typed(`added${round}`)] }, ada),
        async () => test.api.inviteToSeries({ ...ref, people: [typed(`invited${round}`)] }, ada),
        async () => test.api.updateSeries({ ...ref, requiresConfirmation: round % 2 === 0 }, ada),
        async () => test.api.updateSeries({ ...ref, startTime: at(`2027-03-0${1 + round}T18:00`) }, ada),
        async () => test.api.cancelEvent({ eventId: pick(near).id }, ada),
        async () => test.api.updateEvent({ eventId: pick(near).id, durationMinutes: 45 + round }, ada),
        async () => test.app.deliverEvents()
      ])
      expect(results.filter((code) => !wanted.has(code ?? ""))).toEqual([])
      expect(count(results, "ok")).toBeGreaterThan(5)
      await settle()
      await check()
    }
    expect((await members()).length).toBeGreaterThan(5)
  })
})
