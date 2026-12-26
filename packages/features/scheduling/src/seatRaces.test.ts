// What people do at the same moment to a group event, with the reads and writes of each mixed up at random.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  at,
  giveHours,
  guest,
  hostedBy,
  openForBooking,
  openTeam,
  setup,
  setupTeam,
  stopTheClock,
  visitor,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { isSqlite } from "../test/databases.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]

const codeOf = (result: PromiseSettledResult<unknown>) =>
  result.status === "fulfilled" ? "ok" : (result.reason as { code?: string }).code

/** Does several things at once, and returns how each went. */
const atOnce = async (calls: readonly (() => Promise<unknown>)[]) =>
  (await Promise.allSettled(calls.map(async (call) => call()))).map(codeOf)

const typed = (name: string | number) => ({ name: `P${name}`, email: `p${name}@client.test` })

const listOf = <Item>(count: number, make: (index: number) => Item) => Array.from({ length: count }, (_, i) => make(i))

async function openGroupEvent(settings: Partial<NewEvent> = {}) {
  const test = setup({}, { isShuffled: true })
  const maya = test.as("maya")
  const { event } = await test.api.createEvent(
    { title: "Epee", startTime: ten, durationMinutes: 60, isPublic: true, capacity: 1, ...settings },
    maya
  )
  const eventId = event.id
  const join = async (name: string | number) => test.api.book({ eventId, ...typed(name) }, guest)
  const see = async () => (await test.api.getEvent({ eventId }, maya)).event
  /** Asks people to come, and returns what each needs to answer. */
  const invite = async (count: number) => {
    const { bookings } = await test.api.invite({ eventId, people: listOf(count, (i) => typed(`invited${i}`)) }, maya)
    const { keys } = await test.api.getBookingKeys({ bookingIds: bookings.map(({ id }) => id) })
    return bookings.map(({ id }) => ({ bookingId: id, key: keys[id]! }))
  }
  return { test, maya, eventId, join, see, invite }
}

/** Plays something five times, since what's mixed up at random goes another way each time. */
const repeated = (scene: () => Promise<void>) => async () => {
  for (let round = 0; round < Number(process.env.ROUNDS ?? 5); round += 1) {
    await scene()
  }
}

describe("at the same moment, in a group event", () => {
  it("80 people sign up for 12 places", async () => {
    const { test, join, see } = await openGroupEvent({ capacity: 12 })
    const results = await atOnce(listOf(80, (i) => async () => join(i)))
    expect(results.filter((code) => code === "ok")).toHaveLength(12)
    expect(new Set(results)).toEqual(new Set(["ok", "FULL"]))
    expect(await see()).toMatchObject({ coming: 12, seatsLeft: 0 })
    await checkEverything(test)
  })

  // A change gives up after ten seconds, which a crowd can take when other tests keep the computer busy.
  it("everyone signs up for as many places, and nobody hears that it's full", { timeout: 30_000 }, async () => {
    const people = Number(process.env.PEOPLE ?? (isSqlite ? 100 : 40))
    const { test, join, see } = await openGroupEvent({ capacity: people })
    const results = await atOnce(listOf(people, (i) => async () => join(i)))
    expect(new Set(results)).toEqual(new Set(["ok"]))
    expect(await see()).toMatchObject({ coming: people, seatsLeft: 0 })
    await checkEverything(test)
  })

  it(
    "two people without an account say yes to the last seat",
    repeated(async () => {
      const { test, see, invite } = await openGroupEvent()
      const refs = await invite(2)
      const results = await atOnce(
        refs.map((ref) => async () => test.api.answerInvitation({ ...ref, answer: "yes" }, guest))
      )
      expect(results.sort()).toEqual(["FULL", "ok"])
      expect(await see()).toMatchObject({ coming: 1, seatsLeft: 0 })
      await checkEverything(test)
    })
  )

  it(
    "someone signed up, someone said yes and a host added someone, for the last seat",
    repeated(async () => {
      const { test, maya, eventId, join, invite } = await openGroupEvent()
      const [ref] = await invite(1)
      const results = await atOnce([
        async () => join("a"),
        async () => test.api.answerInvitation({ ...ref!, answer: "yes" }, guest),
        async () => test.api.book({ eventId, person: { name: "Dee" } }, maya)
      ])
      expect(results.sort()).toEqual(["FULL", "FULL", "ok"])
      await checkEverything(test)
    })
  )

  it(
    "someone leaves while two want their seat",
    repeated(async () => {
      const { test, join, see } = await openGroupEvent()
      const { booking, key } = await join("first")
      const results = await atOnce([
        async () => test.api.cancelBooking({ bookingId: booking.id, key: key! }, guest),
        async () => join("a"),
        async () => join("b")
      ])
      expect(results[0]).toBe("ok")
      const { coming } = await see()
      expect(coming).toBe(results.slice(1).filter((code) => code === "ok").length)
      expect(coming).toBeLessThanOrEqual(1)
      await checkEverything(test)
    })
  )

  it(
    "people sign up while it's cancelled, and all of them are told",
    repeated(async () => {
      const { test, maya, eventId, join } = await openGroupEvent({ capacity: 10 })
      const results = await atOnce([
        async () => join("a"),
        async () => join("b"),
        async () => test.api.cancelEvent({ eventId }, maya),
        async () => join("c")
      ])
      expect(results[2]).toBe("ok")
      const joined = results.filter((_result, index) => index !== 2)
      expect(joined.every((code) => code === "ok" || code === "CONFLICT")).toBe(true)
      const [message] = await test.sent("event.cancelled")
      expect((message!.data as { people: unknown[] }).people).toHaveLength(
        joined.filter((code) => code === "ok").length
      )
      await checkEverything(test)
    })
  )

  it(
    "the capacity drops while people sign up",
    repeated(async () => {
      const { test, maya, eventId, join, see } = await openGroupEvent({ capacity: 6 })
      const results = await atOnce([
        ...listOf(3, (i) => async () => join(i)),
        async () => test.api.updateEvent({ eventId, capacity: 2 }, maya),
        ...listOf(3, (i) => async () => join(i + 3))
      ])
      expect(results[3]).toBe("ok")
      const { coming, seatsLeft } = await see()
      expect(coming).toBeGreaterThanOrEqual(2)
      expect(seatsLeft).toBe(0)
      // More than two can only be there when they got in before it dropped.
      expect(coming).toBe(results.filter((code) => code === "ok").length - 1)
      await checkEverything(test, { all: new Set(), over: new Set(), crowded: new Set([eventId]) })
    })
  )

  it(
    "someone signed in signs up five times",
    repeated(async () => {
      const { test, eventId, see } = await openGroupEvent({ capacity: 5 })
      const book = async () => test.api.book({ eventId }, test.as("sam"))
      const answers = await Promise.all([book(), book(), book(), book(), book()])
      expect(new Set(answers.map(({ booking }) => booking.id)).size).toBe(1)
      expect(await see()).toMatchObject({ coming: 1, seatsLeft: 4 })
      await checkEverything(test)
    })
  )

  it(
    "a request is confirmed while whoever asked takes it back",
    repeated(async () => {
      const { test, maya, join, see } = await openGroupEvent({ requiresConfirmation: true })
      const { booking, key } = await join("a")
      const { id: bookingId, requestId } = booking
      const results = await atOnce([
        async () => test.api.answerRequest({ bookingId, requestId: requestId!, status: "confirmed" }, maya),
        async () => test.api.cancelBooking({ bookingId, key: key! }, guest)
      ])
      expect(["ok", "CONFLICT"]).toContain(results[0])
      expect(results[1]).toBe("ok")
      expect(await see()).toMatchObject({ coming: 0, seatsLeft: 1, status: "scheduled" })
      await checkEverything(test)
    })
  )

  it(
    "someone says yes and no at once, while the event comes back with another host",
    repeated(async () => {
      const { test, maya, eventId, invite } = await openGroupEvent({ capacity: 2 })
      const [one, two] = await invite(2)
      const answer = async (ref: typeof one, said: "yes" | "no") =>
        test.api.answerInvitation({ ...ref!, answer: said }, guest)
      await answer(one, "yes")
      await test.api.cancelEvent({ eventId }, maya)
      const results = await atOnce([
        async () => test.api.updateEvent({ eventId, status: "scheduled", hosts: hostedBy("theo") }, test.as("ada")),
        async () => answer(two, "yes"),
        async () => answer(two, "yes"),
        async () => answer(one, "no")
      ])
      expect(results[0]).toBe("ok")
      expect(results.slice(1).every((code) => code === "ok" || code === "CONFLICT")).toBe(true)
      await checkEverything(test)
    })
  )

  it("groups of people are invited twice at once, and each is asked once", async () => {
    const { test, maya, eventId } = await openGroupEvent({ capacity: null })
    const people = listOf(30, typed)
    const answers = await Promise.all(listOf(3, async () => test.api.invite({ eventId, people }, maya)))
    expect(answers.map(({ bookings, alreadyIn }) => bookings.length + alreadyIn.length)).toEqual([30, 30, 30])
    expect(answers.reduce((sum, { bookings }) => sum + bookings.length, 0)).toBe(30)
    expect(await test.sent("attendee.invited")).toHaveLength(30)
    await checkEverything(test)
  })

  it(
    "everyone is moved while someone signs up and someone leaves",
    repeated(async () => {
      const { test, maya, eventId, join, see } = await openGroupEvent({ capacity: 10 })
      const [first] = await Promise.all([join("a"), join("b"), join("c")])
      const results = await atOnce([
        async () => test.api.updateEvent({ eventId, startTime: eleven }, maya),
        async () => join("d"),
        async () => test.api.cancelBooking({ bookingId: first.booking.id, key: first.key! }, guest)
      ])
      expect(results).toEqual(["ok", "ok", "ok"])
      expect(await see()).toMatchObject({ coming: 3, startTime: eleven })
      await checkEverything(test)
    })
  )
})

describe("at the same moment, at a time with seats", () => {
  it("40 people book one time of two hosts with 5 seats each", async () => {
    const test = await setupTeam(undefined, {}, { isShuffled: true })
    const eventTypeId = await openTeam(test, hostedBy("ann", "ben"), { capacity: 5 })
    const results = await atOnce(
      listOf(40, (i) => async () => test.api.book({ eventTypeId, startTime: ten, ...typed(i) }, guest))
    )
    expect(results.filter((code) => code === "ok")).toHaveLength(10)
    expect(new Set(results)).toEqual(new Set(["ok", "FULL"]))
    await checkEverything(test)
  })

  it(
    "people move between two times, book them and leave them",
    { timeout: 30_000 },
    repeated(async () => {
      const test = setup({}, { isShuffled: true })
      const { id: eventTypeId } = await openForBooking(test, { capacity: 3 })
      const book = async (name: string, startTime: Date) =>
        test.api.book({ eventTypeId, startTime, ...typed(name) }, guest)
      const made = await Promise.all([book("a", ten), book("b", ten), book("c", eleven), book("d", eleven)])
      const move = async ({ booking, events, key }: (typeof made)[0], startTime: Date) =>
        test.api.rescheduleBooking({ bookingId: booking.id, eventId: events[0]!.id, key: key!, startTime }, guest)
      const results = await atOnce([
        async () => move(made[0], eleven),
        async () => move(made[1], eleven),
        async () => move(made[2], ten),
        async () => test.api.cancelBooking({ bookingId: made[3].booking.id, key: made[3].key! }, guest),
        async () => book("e", ten),
        async () => book("f", eleven)
      ])
      expect(results.filter((code) => code !== "ok" && code !== "FULL" && code !== "TAKEN")).toEqual([])
      await test.app.deliverEvents()
      await checkEverything(test)
    })
  )

  it(
    "a host makes an event while someone books the same time",
    repeated(async () => {
      const test = setup({}, { isShuffled: true })
      const { id: eventTypeId } = await openForBooking(test)
      const [made, booked] = await Promise.allSettled([
        test.api.createEvent({ title: "Class", startTime: ten, durationMinutes: 60 }, test.as("maya")),
        test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
      ])
      if (made.status === "rejected") {
        throw made.reason
      }
      // Whoever comes second knows of the first: the visitor is refused, or the host is told.
      const { event, overlaps } = made.value
      expect([codeOf(booked), overlaps.length]).toEqual(booked.status === "fulfilled" ? ["ok", 1] : ["TAKEN", 0])
      await checkEverything(test, {
        all: new Set([event.id]),
        over: new Set(overlaps.map(({ forEventId }) => forEventId))
      })
    })
  )

  it(
    "an event comes back while someone books its host's time",
    repeated(async () => {
      const test = setup({}, { isShuffled: true })
      const maya = test.as("maya")
      const { id: eventTypeId } = await openForBooking(test)
      const { event } = await test.api.createEvent({ title: "Class", startTime: ten, durationMinutes: 60 }, maya)
      await test.api.cancelEvent({ eventId: event.id }, maya)
      const [back, booked] = await Promise.allSettled([
        test.api.updateEvent({ eventId: event.id, status: "scheduled" }, maya),
        test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
      ])
      if (back.status === "rejected") {
        throw back.reason
      }
      const { overlaps } = back.value
      expect([codeOf(booked), overlaps.length]).toEqual(booked.status === "fulfilled" ? ["ok", 1] : ["TAKEN", 0])
      await checkEverything(test, {
        all: new Set([event.id]),
        over: new Set(overlaps.map(({ forEventId }) => forEventId))
      })
    })
  )

  it(
    "two people ask the same colleague along to two calls",
    repeated(async () => {
      const test = await setupTeam(undefined, {}, { isShuffled: true })
      await giveHours(test, ["priya"])
      const types = [await openTeam(test, hostedBy("ann")), await openTeam(test, hostedBy("ben"))]
      const callers = [test.as("maya"), test.as("theo")]
      const results = await atOnce(
        types.map(
          (eventTypeId, index) => async () =>
            test.api.book({ eventTypeId, startTime: ten, attendeeIds: ["priya"] }, callers[index])
        )
      )
      expect(results.sort()).toEqual(["TAKEN", "ok"])
      await checkEverything(test)
    })
  )

  it(
    "requests run out while others book and a host answers",
    { timeout: 30_000 },
    repeated(async () => {
      vi.setSystemTime(at("2027-01-04T08:00"))
      const test = setup({}, { isShuffled: true })
      const { id: eventTypeId } = await openForBooking(test, {
        capacity: 2,
        requiresConfirmation: true,
        confirmWithin: 60
      })
      const book = async (name: string) => test.api.book({ eventTypeId, startTime: ten, ...typed(name) }, guest)
      const one = await book("a")
      vi.setSystemTime(at("2027-01-04T08:30"))
      const two = await book("b")
      vi.setSystemTime(at("2027-01-04T09:00"))
      const { id: bookingId, requestId } = two.booking
      const results = await atOnce([
        async () => book("c"),
        async () => test.app.deliverEvents(),
        async () => test.api.answerRequest({ bookingId, requestId: requestId!, status: "confirmed" }, test.as("maya")),
        async () => book("d")
      ])
      expect(results.slice(0, 3)).toEqual([results[0], "ok", "ok"])
      expect([results[0], results[3]].sort()).toEqual(["FULL", "ok"])
      await test.app.deliverEvents()
      const { booking } = await test.api.getBooking({ bookingId: one.booking.id, key: one.key! }, guest)
      expect(booking.status).toBe("declined")
      await checkEverything(test)
    })
  )
})
