// What people do at the same moment to a class that repeats, with the reads and writes of each mixed up at random.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, guest, hostedBy, openForBooking, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything, tables, type Place } from "../test/check.js"
import type { WeeklyHours } from "./index.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Told = { people: { bookingId: string }[]; eventIds: string[] }

const codeOf = (result: PromiseSettledResult<unknown>) =>
  result.status === "fulfilled" ? "ok" : (result.reason as { code?: string }).code

/** Does several things at once, and returns how each went. */
const atOnce = async (calls: readonly (() => Promise<unknown>)[]) =>
  (await Promise.allSettled(calls.map(async (call) => call()))).map(codeOf)

const typed = (name: string | number) => ({ name: `P${name}`, email: `p${name}@client.test` })
const listOf = <Item>(count: number, make: (index: number) => Item) => Array.from({ length: count }, (_, i) => make(i))

/** Plays something a few times, since what's mixed up at random goes another way each time. */
const repeated = (scene: () => Promise<void>) => async () => {
  for (let round = 0; round < Number(process.env["ROUNDS"] ?? 4); round += 1) {
    await scene()
  }
}

const allDay = { TU: [["09:00", "21:00"]] } satisfies WeeklyHours

/** A class on Tuesdays at 18:00, 6 times. */
async function open(settings: Partial<NewEvent> = {}) {
  vi.setSystemTime(at("2027-01-04T08:00"))
  const test = setup({}, { isShuffled: true })
  const maya = test.as("maya")
  const { seriesId } = await test.api.createEvent(
    {
      title: "Epee",
      startTime: at("2027-01-05T18:00"),
      durationMinutes: 60,
      timeZone: "UTC",
      recurrence: "FREQ=WEEKLY;COUNT=6",
      isPublic: true,
      capacity: 40,
      ...settings
    },
    maya
  )
  const ref = { seriesId: seriesId! }
  const dates = async () =>
    (
      await test.api.listEvents(
        { ...ref, limit: 100, from: at("2027-01-01T00:00"), status: ["scheduled", "cancelled"] },
        maya
      )
    ).events
  /** Lets everything that was sent arrive, and what that sends. */
  const settle = async () => {
    for (let run = 0; run < 6; run += 1) {
      await test.app.deliverEvents()
    }
    expect(test.errors).toEqual([])
  }
  const places = async () => (await tables(test)).places
  /** How many dates that are on each booking has a place on. */
  const datesEach = async () => {
    const counts = new Map<string, number>()
    const off = new Set((await tables(test)).events.filter(({ status }) => status === "cancelled").map(({ id }) => id))
    const isIn = ({ role, status, eventId }: Place) =>
      role === "attendee" && status === "confirmed" && !off.has(eventId)
    for (const { bookingId } of (await places()).filter(isIn)) {
      counts.set(bookingId ?? "", (counts.get(bookingId ?? "") ?? 0) + 1)
    }
    return [...counts.values()]
  }
  const join = async (name: string | number) => test.api.book({ ...ref, ...typed(name) }, guest)
  await settle()
  return { test, maya, ref, dates, settle, places, datesEach, join }
}

/** How often each person was told, over all the parts of a message. */
async function toldOnce(test: TestApp, type: string) {
  const messages = (await test.sent(type)).map(({ data }) => data as Told)
  const ids = messages.flatMap(({ people }) => people.map(({ bookingId }) => bookingId))
  expect(new Set(ids).size).toBe(ids.length)
  return ids
}

describe("at the same moment, in a class that repeats", () => {
  it(
    "it's cancelled while its next dates are added",
    repeated(async () => {
      const { test, maya, ref, dates, settle } = await open({ recurrence: "FREQ=WEEKLY" })
      const before = (await dates()).length
      await test.goTo(at("2027-01-27T12:00"))
      const results = await atOnce([
        async () => test.api.cancelSeries(ref, maya),
        async () => test.app.deliverEvents(),
        async () => test.app.deliverEvents()
      ])
      expect(results).toEqual(["ok", "ok", "ok"])
      await settle()
      const events = await dates()
      const ahead = events.filter(({ startTime }) => startTime > new Date())
      expect(ahead.every(({ status }) => status === "cancelled")).toBe(true)
      expect([before, before + 3]).toContain(events.length)
      await test.goTo(at("2027-03-01T12:00"))
      await settle()
      expect((await dates()).length).toBe(events.length)
      await checkEverything(test)
    })
  )

  it(
    "moves while people sign up for all of it, and leave",
    repeated(async () => {
      const { test, maya, ref, dates, settle, datesEach, join } = await open()
      const early = await Promise.all(listOf(4, async (i) => join(`early${i}`)))
      const results = await atOnce([
        async () => test.api.updateSeries({ ...ref, startTime: at("2027-01-06T19:00") }, maya),
        ...listOf(6, (i) => async () => join(i)),
        ...early.slice(0, 2).map(
          ({ booking, key }) =>
            async () =>
              test.api.cancelBooking({ bookingId: booking.id, key: key! }, guest)
        )
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      expect((await dates()).map(({ startTime }) => startTime.toISOString().slice(5, 16))).toEqual(
        ["01-06", "01-13", "01-20", "01-27", "02-03", "02-10"].map((day) => `${day}T19:00`)
      )
      expect(await datesEach()).toEqual(listOf(8, () => 6))
      await toldOnce(test, "series.rescheduled")
      await checkEverything(test)
    })
  )

  it(
    "it's cancelled while people sign up and leave",
    repeated(async () => {
      const { test, maya, ref, settle, datesEach, join } = await open()
      const early = await Promise.all(listOf(3, async (i) => join(`early${i}`)))
      const [cancelled, ...others] = await atOnce([
        async () => test.api.cancelSeries(ref, maya),
        ...listOf(5, (i) => async () => join(i)),
        async () => test.api.cancelBooking({ bookingId: early[0]!.booking.id, key: early[0]!.key! }, guest)
      ])
      expect(cancelled).toBe("ok")
      expect(others.every((code) => ["ok", "CONFLICT", "CLOSED"].includes(code ?? ""))).toBe(true)
      await settle()
      // Nobody has a place in it any more, and nobody hears twice that it's off.
      expect(await datesEach()).toEqual([])
      await toldOnce(test, "series.cancelled")
      await checkEverything(test)
    })
  )

  it(
    "ends sooner while people sign up for all of it",
    repeated(async () => {
      const { test, maya, ref, settle, datesEach, join } = await open()
      const results = await atOnce([
        async () => test.api.updateSeries({ ...ref, recurrence: "FREQ=WEEKLY;COUNT=4" }, maya),
        ...listOf(6, (i) => async () => join(i))
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      expect(await datesEach()).toEqual(listOf(6, () => 4))
      await checkEverything(test)
    })
  )

  it(
    "both of two changes stay, and one date that's moved alone",
    repeated(async () => {
      const { test, maya, ref, dates, settle } = await open()
      const [first] = await dates()
      const results = await atOnce([
        async () => test.api.updateSeries({ ...ref, title: "Foil" }, maya),
        async () => test.api.updateSeries({ ...ref, location: "Hall 2" }, test.as("ada")),
        async () => test.api.updateEvent({ eventId: first!.id, startTime: at("2027-01-04T12:00") }, maya)
      ])
      expect(results).toEqual(["ok", "ok", "ok"])
      await settle()
      const events = await dates()
      expect(events.every(({ title, location }) => title === "Foil" && location === "Hall 2")).toBe(true)
      expect(events[0]).toMatchObject({ id: first!.id, startTime: at("2027-01-04T12:00") })
      await checkEverything(test)
    })
  )

  it(
    "its hosts are swapped while one is booked for the time of a date",
    repeated(async () => {
      const { test, ref, settle } = await open()
      const { id: eventTypeId } = await openForBooking(test, {}, { hostId: "theo", hours: allDay, timeZone: "UTC" })
      const [swapped, booked] = await atOnce([
        async () => test.api.updateSeries({ ...ref, hosts: hostedBy("theo") }, test.as("ada")),
        async () => test.api.book({ eventTypeId, startTime: at("2027-01-12T18:00"), ...typed("a") }, guest)
      ])
      expect(swapped).toBe("ok")
      expect(["ok", "TAKEN"]).toContain(booked)
      await settle()
      const { events } = await test.api.listEvents({ hostId: "theo", limit: 100 }, test.as("ada"))
      const all = new Set(events.map(({ id }) => id))
      // A host can be put on something over what they have, and never the other way around.
      await checkEverything(test, { all, over: booked === "ok" ? all : new Set() })
    })
  )

  it(
    "two dates of one booking are given up while a host confirms it twice",
    repeated(async () => {
      const { test, dates, settle, join, places } = await open({ requiresConfirmation: true })
      const { booking, key } = await join("a")
      const ids = (await dates()).map(({ id }) => id)
      const mine = { bookingId: booking.id, key: key! }
      const give = async (index: number) => test.api.cancelBookingEvent({ ...mine, eventId: ids[index]! }, guest)
      const answer = async () =>
        test.api.answerRequest(
          { bookingId: booking.id, requestId: booking.requestId!, status: "confirmed" },
          test.as("maya")
        )
      const results = await atOnce([async () => give(0), async () => give(1), answer, answer])
      expect(results.slice(0, 2)).toEqual(["ok", "ok"])
      expect(results.slice(2).every((code) => ["ok", "CONFLICT"].includes(code ?? ""))).toBe(true)
      await settle()
      const all = await places()
      const of = (index: number) => all.find((one) => one.eventId === ids[index] && one.role === "attendee")
      expect([0, 1].map((index) => of(index)?.status)).toEqual(["cancelled", "cancelled"])
      expect(new Set([2, 3, 4, 5].map((index) => of(index)?.status)).size).toBe(1)
      await checkEverything(test)
    })
  )

  it(
    "two dates of one booking move while a host confirms it",
    repeated(async () => {
      vi.setSystemTime(at("2027-01-04T08:00"))
      const test = setup({}, { isShuffled: true })
      const { id: eventTypeId } = await openForBooking(
        test,
        { recurrence: "FREQ=WEEKLY", maxOccurrences: 6, requiresConfirmation: true, availableDaysInFuture: 60 },
        { hours: allDay, timeZone: "UTC" }
      )
      const startTime = at("2027-01-05T10:00")
      const { booking, events, key } = await test.api.book(
        { eventTypeId, startTime, recurrenceCount: 4, ...typed("a") },
        guest
      )
      const mine = { bookingId: booking.id, key: key! }
      const move = async (index: number) => {
        const day = events[index]!.startTime.toISOString().slice(0, 10)
        return test.api.rescheduleBooking({ ...mine, eventId: events[index]!.id, startTime: at(`${day}T15:00`) }, guest)
      }
      const answer = async (requestId: string) =>
        test.api.answerRequest({ bookingId: booking.id, requestId, status: "confirmed" }, test.as("maya"))
      const [first, second, answered] = await atOnce([
        async () => move(0),
        async () => move(1),
        async () => answer(booking.requestId!)
      ])
      expect([first, second]).toEqual(["ok", "ok"])
      expect(["ok", "CONFLICT"]).toContain(answered)
      const read = async () => test.api.getBooking(mine, guest)
      const after = await read()
      expect(after.events.map((event) => event.startTime.getUTCHours())).toEqual([15, 15, 10, 10])
      // A time that the host hasn't seen is never confirmed.
      expect(after.events.slice(0, 2).map(({ status }) => status)).toEqual(["pending", "pending"])
      expect(new Set(after.events.slice(2).map(({ status }) => status)).size).toBe(1)
      // One more yes is for everything that's still waiting.
      await answer(after.booking.requestId!)
      expect((await read()).events.map(({ status }) => status)).toEqual(listOf(4, () => "confirmed"))
      for (let run = 0; run < 4; run += 1) {
        await test.app.deliverEvents()
      }
      expect(test.errors).toEqual([])
      await checkEverything(test)
    })
  )

  it(
    "someone signs up while their account is moved, or their organization is removed",
    repeated(async () => {
      const { test, ref, settle, places } = await open()
      const book = async () => test.api.book(ref, test.as("theo"))
      await atOnce([
        book,
        async () => test.api.moveUser({ fromUserId: "theo", toUserId: "priya" }),
        async () => test.api.moveUser({ fromUserId: "theo", toUserId: "priya" })
      ])
      await settle()
      while (!(await test.api.moveUser({ fromUserId: "theo", toUserId: "priya" })).done) {
        // A part at a time.
      }
      expect((await places()).filter(({ userId, eventId }) => userId === "theo" && eventId !== null)).toEqual([])
      await checkEverything(test)

      const removal = async () => test.api.removeOrganization({ orgId: "acme" })
      await atOnce([...listOf(3, (i) => async () => test.api.book({ ...ref, ...typed(i) }, guest)), removal])
      while (!(await removal()).done) {
        // The same.
      }
      await settle()
      const { bookings, events, series } = await tables(test)
      expect([bookings, events, series]).toEqual([[], [], []])
      expect((await places()).filter(({ eventId }) => eventId !== null)).toEqual([])
    })
  )

  it("it's right after a rush of everything there is to do", { timeout: 60_000 }, async () => {
    const { test, ref, dates, settle, datesEach, join } = await open({ recurrence: "FREQ=WEEKLY", capacity: 12 })
    const ada = test.as("ada")
    const booked: { bookingId: string; key: string }[] = []
    const pick = <Item>(items: readonly Item[]) => items[Math.floor(Math.random() * items.length)]!
    const wanted = new Set(["ok", "FULL", "CONFLICT", "CLOSED", "TAKEN", "NOT_FOUND"])
    let people = 0
    for (let round = 0; round < 5; round += 1) {
      const ahead = (await dates()).filter(({ startTime }) => startTime > new Date())
      const near = ahead.slice(0, 6)
      const things: (() => Promise<unknown>)[] = [
        ...listOf(4, () => async () => {
          const { booking, key } = await join((people += 1))
          booked.push({ bookingId: booking.id, key: key! })
        }),
        async () => test.api.book({ eventId: pick(near).id, ...typed(`one${round}`) }, guest),
        async () => booked.length > 0 && test.api.cancelBooking(pick(booked), guest),
        async () =>
          booked.length > 0 && test.api.cancelBookingEvent({ ...pick(booked), eventId: pick(near).id }, guest),
        async () => test.api.updateSeries({ ...ref, title: `Round ${round}`, fromEventId: pick(near).id }, ada),
        async () => test.api.updateSeries({ ...ref, startTime: at(`2027-03-0${1 + round}T18:00`) }, ada),
        async () => test.api.updateSeries({ ...ref, hosts: hostedBy(pick(["maya", "theo", "priya"])) }, ada),
        async () => test.api.updateEvent({ eventId: pick(near).id, durationMinutes: 45 + round }, ada),
        async () => test.api.cancelEvent({ eventId: pick(near).id }, ada),
        async () => test.app.deliverEvents()
      ]
      const results = await atOnce(things)
      expect(results.filter((code) => !wanted.has(code ?? ""))).toEqual([])
      expect(results.filter((code) => code === "ok").length).toBeGreaterThan(4)
      await settle()
      const all = new Set((await dates()).map(({ id }) => id))
      await checkEverything(test, { all, over: all, crowded: new Set() })
    }
    expect((await datesEach()).length).toBeGreaterThan(0)
  })
})
