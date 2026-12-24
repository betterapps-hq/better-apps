// What people do at the same moment, with the reads and writes of each mixed up at random.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  at,
  guest,
  hostedBy,
  openForBooking,
  openTeam,
  refusal,
  setup,
  setupTeam,
  stopTheClock,
  visitor,
  type TestApp
} from "../test/app.js"
import type { Overlap } from "./index.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")
const halfHour = 30 * 60_000

const codeOf = (result: PromiseSettledResult<unknown>) =>
  result.status === "fulfilled" ? "ok" : (result.reason as { code?: string }).code

type Place = {
  id: string
  eventId: string
  role: string
  status: string
  userId: string | null
  email: string | null
  bookingId: string | null
  startTime: number
  busyFrom: number | null
  busyTo: number | null
  busyNumber: number | null
  answerBy: number | null
  orgId: string
  eventTypeId: string | null
  createdAt: number
}

type EventRow = {
  id: string
  status: string
  startTime: number
  endTime: number
  orgId: string
  eventTypeId: string | null
  settings: string
  lastNumber: number
}

function tables({ database }: Pick<TestApp, "database">) {
  const names = database.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
    name: string
  }[]
  const all = <Row>(ending: RegExp) => {
    const name = names.find((table) => ending.test(table.name))!.name
    return database.sqlite.prepare(`SELECT * FROM "${name}"`).all() as Row[]
  }
  return {
    places: all<Record<string, unknown>>(/attendee/i),
    events: all<Record<string, unknown>>(/event$/i),
    log: all<Record<string, unknown>>(/log$/i),
    typeHosts: all<Record<string, unknown>>(/type_?host$/i),
    bookings: all<Record<string, unknown>>(/booking$/i)
  }
}

/** Columns by the name the code gives them, whatever the database calls them. */
function named<Row>(row: Record<string, unknown>): Row {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      value
    ])
  ) as Row
}

/** Events that hosts were put on, which nothing refuses. `over` are the ones that the answer said were in the way. */
type PutOn = { all: Set<string>; over: Set<string> }

/**
 * Fails when someone is in two places, or when a value that's kept twice isn't the same in both. A turn that's given back
 * is settled just after it's saved, so while other calls are still going that isn't looked at.
 */
function checkEverything(
  test: Pick<TestApp, "database">,
  { all, over }: PutOn = { all: new Set(), over: new Set() },
  { isStillGoing = false } = {}
) {
  const { places: placeRows, events: eventRows, log, typeHosts, bookings } = tables(test)
  // The others only keep a number.
  const places = placeRows.map((row) => named<Place>(row)).filter(({ eventId }) => eventId !== null)
  const events = new Map(eventRows.map((row) => named<EventRow>(row)).map((event) => [event.id, event]))
  const problems: string[] = []
  const busy = places.filter((row) => row.busyFrom !== null && row.role === "host")
  for (const [index, one] of busy.entries()) {
    for (const other of busy.slice(index + 1)) {
      const pair = [one, other]
      // Someone who's put on an event can lose a break. That isn't something they have on, so the answer doesn't say so.
      const [first, second] = pair.map(({ eventId, busyFrom, busyTo }) => {
        const { startTime, endTime } = events.get(eventId)!
        return pair.some((place) => all.has(place.eventId)) ? [startTime, endTime] : [busyFrom!, busyTo!]
      })
      const isOverlap = first![0]! < second![1]! && first![1]! > second![0]!
      if (one.userId === other.userId && isOverlap && !pair.some((place) => over.has(place.eventId))) {
        problems.push(`${one.userId} is in two places`)
      }
    }
  }
  for (const { id, email } of bookings.map((row) => named<{ id: string; email: string | null }>(row))) {
    if (places.some((place) => place.bookingId === id && place.userId === null && place.email !== email)) {
      problems.push(`a place isn't under its booking's address, ${email}`)
    }
  }
  for (const place of places.filter(({ status }) => status === "replaced")) {
    if (place.busyFrom !== null || place.busyTo !== null) {
      problems.push(`${place.userId} is still busy with an event they were taken off`)
    }
  }
  const waiting = new Map(
    places.filter(({ status }) => status === "pending").map(({ eventId, answerBy }) => [eventId, answerBy])
  )
  for (const { role, eventId, answerBy, status } of places) {
    const expected = status === "replaced" ? null : (waiting.get(eventId) ?? null)
    if (answerBy !== expected) {
      problems.push(`the ${role} is held until ${answerBy}, and not ${expected}`)
    }
  }
  for (const place of places.filter(({ status }) => status !== "replaced")) {
    const event = events.get(place.eventId)!
    const settings = JSON.parse(event.settings) as { bufferBefore: number; bufferAfter: number }
    const isOn = event.status === "scheduled" && ["confirmed", "pending"].includes(place.status)
    const [before, after] = place.role === "host" ? [settings.bufferBefore, settings.bufferAfter] : [0, 0]
    const expected = {
      startTime: event.startTime,
      orgId: event.orgId,
      eventTypeId: event.eventTypeId,
      busyFrom: isOn ? event.startTime - before * 60_000 : null,
      busyTo: isOn ? event.endTime + after * 60_000 : null
    }
    for (const [name, value] of Object.entries(expected)) {
      if (place[name as keyof Place] !== value) {
        problems.push(`the ${place.role}'s ${name} is ${place[name as keyof Place]}, and not ${value}`)
      }
    }
  }
  for (const { userId, eventTypeId, lastTurnAt } of typeHosts.map((row) =>
    named<{ userId: string; eventTypeId: string; lastTurnAt: number | null }>(row)
  )) {
    const turns = busy.filter((place) => place.userId === userId && place.eventTypeId === eventTypeId)
    const newest = Math.max(0, ...turns.map(({ createdAt }) => createdAt))
    if (newest > (lastTurnAt ?? 0)) {
      problems.push(`${userId} had a turn that doesn't count`)
    }
    // Turns that are given in the same millisecond get one after the other.
    if (!isStillGoing && (lastTurnAt ?? 0) > newest + 1000) {
      problems.push(`${userId} gave a turn back that still counts`)
    }
  }
  const entries = log.map((row) => named<{ eventId: string; logKey: string }>(row))
  for (const event of events.values()) {
    const count = entries.filter(({ logKey }) => new RegExp(`^event:${event.id}:\\d+$`).test(logKey)).length
    if (count !== event.lastNumber) {
      problems.push(`an event has ${count} entries, and its last number is ${event.lastNumber}`)
    }
  }
  expect(problems).toEqual([])
}

describe("at the same moment", () => {
  it("gives one time to one of 40 people", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, async (_, index) =>
        test.api.book({ eventTypeId, startTime: ten, name: `Person ${index}`, email: `p${index}@client.test` }, guest)
      )
    )
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    expect(new Set(results.map(codeOf))).toEqual(new Set(["ok", "TAKEN"]))
    checkEverything(test)
  })

  it("gives a host's time once when it's booked for two event types", async () => {
    const test = setup({}, { isShuffled: true })
    const [long, short] = [await openForBooking(test, { durationMinutes: 60 }), await openForBooking(test)]
    for (let day = 5; day < 9; day += 1) {
      const results = await Promise.allSettled([
        test.api.book({ eventTypeId: long.id, startTime: at(`2027-01-0${day}T10:00`), ...visitor }, guest),
        test.api.book({ eventTypeId: short.id, startTime: at(`2027-01-0${day}T10:30`), ...visitor }, guest)
      ])
      expect(results.map(codeOf).sort()).toEqual(["TAKEN", "ok"])
    }
    checkEverything(test)
  })

  it("lets one of two through when a call moves to a time someone books", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    for (let day = 5; day < 9; day += 1) {
      const time = (hour: string) => at(`2027-01-0${day}T${hour}`)
      const { booking, events, key } = await test.api.book({ eventTypeId, startTime: time("10:00"), ...visitor }, guest)
      const results = await Promise.allSettled([
        test.api.rescheduleBooking(
          { bookingId: booking.id, eventId: events[0]!.id, key: key ?? "", startTime: time("11:00") },
          guest
        ),
        test.api.book({ eventTypeId, startTime: time("11:00"), name: "Other", email: "other@client.test" }, guest)
      ])
      expect(results.map(codeOf).sort()).toEqual(["TAKEN", "ok"])
    }
    checkEverything(test)
  })

  it("notices a call that was booked and moved there while someone's booking was held up", async () => {
    let isHeld = true
    let release = (): void => undefined
    const slow = new Promise<void>((resolve) => (release = resolve))
    const getBusyTimes = vi.fn<() => Promise<[]>>(async () => {
      if (isHeld) {
        isHeld = false
        await slow
      }
      return []
    })
    const test = setup({ getBusyTimes })
    const { id: eventTypeId } = await openForBooking(test)
    const late = test.api.book({ eventTypeId, startTime: eleven, name: "Late", email: "late@client.test" }, guest)
    await vi.waitFor(() => expect(getBusyTimes).toHaveBeenCalledOnce())
    // It has read an empty day by now, and saves only after the next two are done.
    await new Promise((resolve) => setTimeout(resolve, 20))
    const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const move = { bookingId: booking.id, eventId: events[0]!.id, key: key ?? "" }
    await test.api.rescheduleBooking({ ...move, startTime: eleven }, guest)
    release()
    expect(await refusal(late)).toBe("TAKEN")
    checkEverything(test)
    // The number that the move took has a row of its own, which goes with a later move.
    const numbers = () => tables(test).places.filter((row) => named<Place>(row).eventId === null)
    expect(numbers()).toHaveLength(1)
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000)
    await test.api.rescheduleBooking({ ...move, startTime: at("2027-01-05T14:00") }, guest)
    await test.api.rescheduleBooking({ ...move, startTime: at("2027-01-05T15:00") }, guest)
    expect(numbers()).toHaveLength(2)
  })

  it("ends a call that's moved twice at one of the two times", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const move = { bookingId: booking.id, eventId: events[0]!.id, key: key ?? "" }
    const results = await Promise.allSettled([
      test.api.rescheduleBooking({ ...move, startTime: eleven }, guest),
      test.api.rescheduleBooking({ ...move, startTime: at("2027-01-05T12:00") }, guest),
      test.api.book(
        { eventTypeId, startTime: at("2027-01-05T12:00"), name: "Other", email: "other@client.test" },
        guest
      )
    ])
    expect(results[0]).toMatchObject({ status: "fulfilled" })
    checkEverything(test)
  })

  it("never takes a time from someone while a host says no to it and they move it", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    for (let day = 5; day < 9; day += 1) {
      const startTime = at(`2027-01-0${day}T10:00`)
      const { booking, events, key } = await test.api.book({ eventTypeId, startTime, ...visitor }, guest)
      const about = { bookingId: booking.id, eventId: events[0]!.id }
      const results = await Promise.allSettled([
        test.api.requestReschedule({ ...about, answer: "no" }, test.as("maya")),
        test.api.rescheduleBooking(
          { ...about, key: key ?? "", startTime: new Date(startTime.getTime() + 2 * halfHour) },
          guest
        )
      ])
      expect(results.map(codeOf)).toEqual(["ok", "ok"])
    }
    checkEverything(test)
  })

  it("gives a time the host proposed to whoever is first", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    for (let day = 5; day < 9; day += 1) {
      const [startTime, proposed] = [at(`2027-01-0${day}T10:00`), at(`2027-01-0${day}T11:00`)]
      const { booking, events, key } = await test.api.book({ eventTypeId, startTime, ...visitor }, guest)
      const about = { bookingId: booking.id, eventId: events[0]!.id }
      await test.api.requestReschedule(
        { ...about, answer: "maybe", proposedTime: { startTime: proposed } },
        test.as("maya")
      )
      const results = await Promise.allSettled([
        test.api.rescheduleBooking({ ...about, key: key ?? "", startTime: proposed }, guest),
        test.api.book({ eventTypeId, startTime: proposed, name: "Other", email: "other@client.test" }, guest)
      ])
      expect(results.map(codeOf).sort()).toEqual(["TAKEN", "ok"])
    }
    checkEverything(test)
  })

  it("takes no more in a day than the event type or the host allows", async () => {
    const test = setup({}, { isShuffled: true })
    const [demo, intro] = [await openForBooking(test, { maxPerDay: 1 }), await openForBooking(test)]
    const bookBoth = async (day: number, eventTypeIds: readonly [string, string]) => {
      const [first, second] = eventTypeIds
      const results = await Promise.allSettled([
        test.api.book({ eventTypeId: first, startTime: at(`2027-01-0${day}T10:00`), ...visitor }, guest),
        test.api.book({ eventTypeId: second, startTime: at(`2027-01-0${day}T14:00`), ...visitor }, guest)
      ])
      return results.map(codeOf).filter((code) => code === "ok").length
    }
    for (let day = 5; day < 7; day += 1) {
      expect(await bookBoth(day, [demo.id, demo.id])).toBe(1)
    }
    const { schedules } = await test.api.listSchedules({}, test.as("maya"))
    const usual = schedules.find(({ isDefault }) => isDefault)
    await test.api.updateSchedule({ scheduleId: usual?.id ?? "", maxPerDay: 1 }, test.as("maya"))
    for (let day = 7; day < 9; day += 1) {
      expect(await bookBoth(day, [demo.id, intro.id])).toBe(1)
    }
    checkEverything(test)
  })

  it("lets a host book over a call without closing the time beside it", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const beside = new Date(ten.getTime() + halfHour)
    const other = { eventTypeId, startTime: beside, name: "Other", email: "other@client.test" }
    const over = { eventTypeId, startTime: ten, person: { name: "VIP" }, allowConflicts: true } as const
    const results = await Promise.allSettled([
      test.api.book(over, test.as("maya")),
      test.api.book(other, guest),
      test.api.book({ ...other, name: "Another" }, guest)
    ])
    expect(codeOf(results[0]!)).toBe("ok")
    expect(results.slice(1).map(codeOf).sort()).toEqual(["TAKEN", "ok"])
  })

  it("sends a booking once when it's sent five times", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    const input = { eventTypeId, startTime: ten, ...visitor, idempotencyKey: crypto.randomUUID() }
    const results = await Promise.all(Array.from({ length: 5 }, async () => test.api.book(input, guest)))
    expect(new Set(results.map(({ booking }) => booking.id)).size).toBe(1)
    expect(await test.sent("booking.confirmed")).toHaveLength(1)
    checkEverything(test)
  })

  it("keeps a new address when the name is corrected as well", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    for (let day = 5; day < 9; day += 1) {
      const startTime = at(`2027-01-0${day}T10:00`)
      const { booking } = await test.api.book({ eventTypeId, startTime, ...visitor }, guest)
      const update = async (change: { name: string } | { email: string }) =>
        test.api.updateBooking({ bookingId: booking.id, ...change }, test.as("maya"))
      await Promise.all([
        update({ name: "Vic V." }),
        update({ email: `new${day}@client.test` }),
        update({ name: "Vic" })
      ])
      expect((await test.api.getBooking({ bookingId: booking.id })).booking.email).toBe(`new${day}@client.test`)
    }
    checkEverything(test)
  })

  it("gives an event type to one of two hosts that managers pick", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    const give = async (userId: string) =>
      test.api.updateEventType({ eventTypeId, hosts: [{ userId }] }, test.as("ada"))
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([give("maya"), give("theo"), give("priya")])
      expect((await test.api.getEventType({ eventTypeId })).eventType.hosts).toHaveLength(1)
    }
  })

  it("keeps both settings when two people each change one", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    const change = async (settings: object) => test.api.updateEventType({ eventTypeId, ...settings }, test.as("ada"))
    for (const minutes of [5, 10, 15]) {
      await Promise.all([change({ bufferBefore: minutes }), change({ bufferAfter: minutes })])
      expect((await test.api.getEventType({ eventTypeId })).eventType).toMatchObject({
        bufferBefore: minutes,
        bufferAfter: minutes
      })
    }
  })

  it("sends the reminder of a call that's moved while an earlier one is being sent", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, {
      reminders: [{ recipient: "attendees", minutesBeforeEvent: 60 }]
    })
    const { events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    await test.forget()
    const { getUsers } = test.identity
    // The reminder looks its people up after it read the event, and that's when a host moves it.
    let isMoved = false
    test.identity.getUsers = async (userIds) => {
      if (!isMoved) {
        isMoved = true
        await test.api.updateEvent({ eventId: events[0]!.id, startTime: at("2027-01-05T14:00") }, test.as("maya"))
      }
      return getUsers!(userIds)
    }
    await test.goTo(at("2027-01-05T09:00"))
    expect(isMoved).toBe(true)
    await test.forget()
    await test.goTo(at("2027-01-05T13:00"))
    expect(await test.sent("event.reminder")).toMatchObject([
      { data: { event: { startTime: "2027-01-05T14:00:00.000Z" } } }
    ])
  })

  it("cancels once when it's cancelled from both sides", async () => {
    const test = setup({}, { isShuffled: true })
    const { id: eventTypeId } = await openForBooking(test)
    const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const results = await Promise.allSettled([
      test.api.cancelBooking({ bookingId: booking.id, key: key ?? "" }, guest),
      test.api.cancelEvent({ eventId: events[0]!.id }, test.as("maya")),
      test.api.cancelBooking({ bookingId: booking.id }, test.as("maya"))
    ])
    expect(results.map(codeOf)).toEqual(["ok", "ok", "ok"])
    checkEverything(test)
  })

  it("gives one time to as many people as there are hosts", async () => {
    const test = await setupTeam(undefined, {}, { isShuffled: true })
    const turns = await openTeam(test, hostedBy("ann", "ben", "cat"))
    const groups = await openTeam(test, [
      { userId: "ann", group: "sales" },
      { userId: "ben", group: "sales" },
      { userId: "dan", group: "engineers" },
      { userId: "eli", group: "engineers" }
    ])
    const together = await openTeam(test, hostedBy("cat", "dan"), { availabilityMethod: "collective" })
    const bookAll = async (eventTypeIds: readonly string[], startTime: Date) => {
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, async (_, index) =>
          test.api.book({ eventTypeId: eventTypeIds[index % eventTypeIds.length]!, startTime, ...visitor }, guest)
        )
      )
      expect([...new Set(results.map(codeOf))].sort()).toEqual(["TAKEN", "ok"])
      return results.map(codeOf).filter((code) => code === "ok").length
    }
    expect(await bookAll([turns], ten)).toBe(3)
    expect(await bookAll([groups], eleven)).toBe(2)
    expect(await bookAll([together], at("2027-01-05T12:00"))).toBe(1)
    await bookAll([turns, groups, together], at("2027-01-05T13:00"))
    checkEverything(test)
  })

  it("gets a crowd in when booking opens, each at their own time, and shares them out", async () => {
    const test = await setupTeam(undefined, {}, { isShuffled: true })
    const team = ["ann", "ben", "cat", "dan", "eli"]
    const eventTypeId = await openTeam(test, hostedBy(...team), { durationMinutes: 30 })
    const results = await Promise.allSettled(
      Array.from({ length: 60 }, async (_, index) =>
        test.api.book({ eventTypeId, startTime: new Date(ten.getTime() + (index % 12) * halfHour), ...visitor }, guest)
      )
    )
    // Five hosts, and each of the twelve times for five people.
    expect(new Set(results.map(codeOf))).toEqual(new Set(["ok"]))
    checkEverything(test)
  })

  it("gives every turn back when several of a host's calls are cancelled at once", async () => {
    const test = await setupTeam(undefined, {}, { isShuffled: true })
    const eventTypeId = await openTeam(test, hostedBy("ann", "ben"))
    const bookAt = async (hour: number) => {
      test.goTo(new Date(at("2027-01-04T08:00").getTime() + hour * 60 * 60_000))
      const input = { eventTypeId, startTime: new Date(ten.getTime() + hour * 60 * 60_000), hostId: "ann" }
      return test.api.book({ ...input, ...visitor }, test.as("ada"))
    }
    for (let round = 0; round < 8; round += 1) {
      const booked = [await bookAt(0), await bookAt(1), await bookAt(2), await bookAt(3)]
      await Promise.all(
        booked.slice(1).map(async ({ booking }) => test.api.cancelBooking({ bookingId: booking.id }, test.as("ada")))
      )
      checkEverything(test)
      await test.api.cancelBooking({ bookingId: booked[0]!.booking.id }, test.as("ada"))
      checkEverything(test)
      expect(await test.api.getBooking({ bookingId: booked[0]!.booking.id })).toMatchObject({
        booking: { status: "cancelled" }
      })
    }
  })

  it("books once when it's sent five times, whoever's turn it is by then", async () => {
    const test = await setupTeam(undefined, {}, { isShuffled: true })
    const eventTypeId = await openTeam(test, hostedBy("ann", "ben", "cat", "dan"), {
      availabilityMethod: "maxFairness"
    })
    const input = { eventTypeId, startTime: ten, ...visitor, idempotencyKey: crypto.randomUUID() }
    const results = await Promise.all(Array.from({ length: 5 }, async () => test.api.book(input, guest)))
    expect(new Set(results.map(({ events }) => events[0]?.hosts[0]?.userId)).size).toBe(1)
    expect(await test.sent("booking.confirmed")).toHaveLength(1)
    checkEverything(test)
  })

  it("keeps every host's calendar right while a team books, swaps, moves and cancels", async () => {
    const test = await setupTeam(undefined, {}, { isShuffled: true })
    const team = ["ann", "ben", "cat", "dan", "eli"]
    const eventTypes = [
      await openTeam(test, hostedBy(...team), { bufferAfter: 15 }),
      await openTeam(test, hostedBy("ann", "ben"), { availabilityMethod: "collective", durationMinutes: 45 }),
      await openTeam(test, [{ userId: "cat", isFixed: true }, ...hostedBy("dan", "eli")], { durationMinutes: 30 }),
      await openTeam(test, hostedBy(...team), { availabilityMethod: "maxFairness" })
    ]
    const pick = <Item>(list: readonly Item[]): Item => list[Math.floor(Math.random() * list.length)]!
    const anyTime = () =>
      new Date(at(`2027-01-0${pick([5, 6, 7])}T09:00`).getTime() + Math.floor(Math.random() * 16) * halfHour)
    const booked: { bookingId: string; eventId: string }[] = []
    const putOn: PutOn = { all: new Set(), over: new Set() }
    const remember =
      (eventId: string) =>
      ({ overlaps }: { overlaps: unknown[] }) => {
        putOn.all.add(eventId)
        if (overlaps.length > 0) {
          putOn.over.add(eventId)
        }
      }
    const book = async () => {
      // No two people are ever at it in the same millisecond, or it can't be told whose turn was last.
      vi.setSystemTime(Date.now() + 1)
      const input = { eventTypeId: pick(eventTypes), startTime: anyTime(), ...visitor }
      const { booking, events } = await test.api.book(input, guest)
      booked.push({ bookingId: booking.id, eventId: events[0]!.id })
    }
    const change = async (): Promise<unknown> => {
      if (booked.length === 0) {
        return book()
      }
      const { bookingId, eventId } = pick(booked)
      const swap = async () => {
        vi.setSystemTime(Date.now() + 1)
        const hosts = hostedBy(...new Set([pick(team), pick(team)]))
        return test.api.updateEvent({ eventId, hosts }).then(remember(eventId))
      }
      return pick([
        async () => test.api.rescheduleBooking({ bookingId, eventId, startTime: anyTime() }),
        async () => test.api.cancelBooking({ bookingId }),
        async () => test.api.cancelEvent({ eventId }),
        async () => test.api.updateEvent({ eventId, status: "scheduled" }).then(remember(eventId)),
        swap,
        swap
      ])()
    }
    const codes = new Set<string | undefined>()
    for (let round = 0; round < 15; round += 1) {
      await test.goTo(new Date(Date.now() + 60_000))
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, async () => (Math.random() < 0.6 ? book() : change()))
      )
      results.map(codeOf).forEach((code) => codes.add(code))
      checkEverything(test, putOn)
    }
    expect([...codes].filter((code) => !["ok", "TAKEN", "CLOSED", "CONFLICT"].includes(code ?? ""))).toEqual([])
    expect(booked.length).toBeGreaterThan(20)
    expect(putOn.over.size).toBeLessThan(booked.length)
  })

  it("puts whoever is swapped in on an event once, and nobody else books them then", async () => {
    const test = await setupTeam(undefined, {}, { isShuffled: true })
    const [ann, ben] = [await openTeam(test, hostedBy("ann")), await openTeam(test, hostedBy("ben"))]
    for (let day = 5; day < 9; day += 1) {
      const startTime = at(`2027-01-0${day}T10:00`)
      const { events } = await test.api.book({ eventTypeId: ann, startTime, ...visitor }, guest)
      const eventId = events[0]!.id
      const swap = async () => test.api.updateEvent({ eventId, hosts: hostedBy("ben") }, test.as("ada"))
      const results = await Promise.allSettled([
        swap(),
        swap(),
        test.api.book({ eventTypeId: ben, startTime, ...visitor }, guest)
      ])
      const [first, second, booking] = results
      expect([codeOf(first!), codeOf(second!)]).toEqual(["ok", "ok"])
      const { event } = await test.api.getEvent({ eventId })
      expect(event.hosts.map(({ userId }) => userId)).toEqual(["ben"])
      const overlaps = results
        .slice(0, 2)
        .flatMap((result) => (result.status === "fulfilled" ? (result.value as { overlaps: unknown[] }).overlaps : []))
      // Either the booking was first, and whoever swapped was told, or it was refused.
      expect(codeOf(booking!) === "TAKEN" ? overlaps.length === 0 : overlaps.length > 0).toBe(true)
    }
  })

  it.each([
    ["a host", hostedBy("ann")],
    ["a team", hostedBy("ann", "ben", "cat")],
    ["two who attend together", hostedBy("ann", "ben").map((host) => ({ ...host, isFixed: true }))]
  ])(
    "never has %s in two places while people book one day, move and cancel, and some are held up",
    async (_, hosts) => {
      const test = await setupTeam(undefined, {}, { isShuffled: true })
      const eventTypeId = await openTeam(test, hosts)
      const anyTime = () => new Date(at("2027-01-05T09:00").getTime() + Math.floor(Math.random() * 16) * halfHour)
      const codes = new Set<string | undefined>()
      const run = async <Result>(call: Promise<Result>): Promise<Result | null> => {
        const [result] = await Promise.allSettled([call])
        codes.add(codeOf(result))
        return result.status === "fulfilled" ? result.value : null
      }
      await Promise.all(
        Array.from({ length: 8 }, async () => {
          for (let round = 0; round < 12; round += 1) {
            // Two people never book in the same millisecond, or it can't be told whose turn was last.
            vi.setSystemTime(Date.now() + 1)
            const made = await run(test.api.book({ eventTypeId, startTime: anyTime(), ...visitor }, guest))
            if (made) {
              const bookingId = made.booking.id
              const move = { bookingId, eventId: made.events[0]!.id, key: made.key ?? "" }
              await run(test.api.rescheduleBooking({ ...move, startTime: anyTime() }, guest))
              await run(test.api.rescheduleBooking({ ...move, startTime: anyTime() }, guest))
              checkEverything(test, undefined, { isStillGoing: true })
              await run(test.api.cancelBooking({ bookingId, key: move.key }, guest))
            }
          }
        })
      )
      expect(codes).toEqual(new Set(["ok", "TAKEN"]))
      checkEverything(test)
    }
  )

  /** Asks Maya for a call, and says what's needed to answer it. */
  async function ask(test: TestApp, eventTypeId: string, startTime: Date) {
    const { booking, events, key } = await test.api.book({ eventTypeId, startTime, ...visitor }, guest)
    const requestId = booking.requestId!
    const answer = async (status: "confirmed" | "declined") =>
      test.api.answerRequest({ bookingId: booking.id, requestId, status }, test.as("maya"))
    const statusNow = async () => (await test.api.getBooking({ bookingId: booking.id })).booking.status
    return { about: { bookingId: booking.id, eventId: events[0]!.id, key: key ?? "" }, answer, statusNow }
  }

  it("takes one answer to a request when two hosts give different ones", async () => {
    const test = setup({}, { isShuffled: true }) as TestApp
    const { id: eventTypeId } = await openForBooking(test, { requiresConfirmation: true })
    for (let day = 5; day < 9; day += 1) {
      const { answer, statusNow } = await ask(test, eventTypeId, at(`2027-01-0${day}T10:00`))
      await test.forget()
      const results = await Promise.allSettled([answer("confirmed"), answer("declined"), answer("confirmed")])
      const isConfirmed = codeOf(results[1]) !== "ok"
      const [yes, no] = isConfirmed ? ["ok", "CONFLICT"] : ["CONFLICT", "ok"]
      expect(results.map(codeOf)).toEqual([yes, no, yes])
      expect(await statusNow()).toBe(isConfirmed ? "confirmed" : "declined")
      expect(await test.sent()).toMatchObject([{ type: isConfirmed ? "booking.confirmed" : "booking.declined" }])
    }
    checkEverything(test)
  })

  it("never confirms a time that whoever booked has just left", async () => {
    const test = setup({}, { isShuffled: true }) as TestApp
    const { id: eventTypeId } = await openForBooking(test, { requiresConfirmation: true })
    for (let day = 5; day < 9; day += 1) {
      const moved = await ask(test, eventTypeId, at(`2027-01-0${day}T10:00`))
      const [yes] = await Promise.allSettled([
        moved.answer("confirmed"),
        test.api.rescheduleBooking({ ...moved.about, startTime: at(`2027-01-0${day}T11:00`) }, guest)
      ])
      expect(["ok", "CONFLICT"]).toContain(codeOf(yes))
      // Whichever came first, nobody has said yes to eleven.
      expect(await moved.statusNow()).toBe("pending")

      const { about, answer, statusNow } = await ask(test, eventTypeId, at(`2027-01-0${day}T14:00`))
      const { bookingId, key } = about
      const results = await Promise.allSettled([answer("confirmed"), test.api.cancelBooking({ bookingId, key }, guest)])
      expect(["ok", "CONFLICT"]).toContain(codeOf(results[0]))
      expect(codeOf(results[1])).toBe("ok")
      expect(await statusNow()).toBe("cancelled")
    }
    checkEverything(test)
  })

  it("gives the time to one of two when a yes comes at the last moment and someone books right after it", async () => {
    const test = setup({}, { isShuffled: true }) as TestApp
    const { id: eventTypeId } = await openForBooking(test, { requiresConfirmation: true, confirmWithin: 60 })
    for (let round = 0; round < 24; round += 1) {
      const day = String(5 + Math.floor(round / 6)).padStart(2, "0")
      const startTime = at(`2027-01-${day}T${9 + (round % 6)}:00`.replace("T9:", "T09:"))
      const { answer, statusNow } = await ask(test, eventTypeId, startTime)
      await test.forget()
      const began = Date.now()
      vi.setSystemTime(began + 60 * 60_000 - 1)
      const yes = answer("confirmed")
      for (let turns = round % 8; turns > 0; turns -= 1) {
        await new Promise((resolve) => setImmediate(resolve))
      }
      vi.setSystemTime(began + 60 * 60_000)
      const next = test.api.book({ eventTypeId, startTime, name: "Next", email: "next@client.test" }, guest)
      const timer = round % 2 === 0 ? test.app.deliverEvents() : null
      const [first, second] = await Promise.allSettled([yes, next, timer])
      expect([
        ["ok", "TAKEN", "confirmed"],
        ["CLOSED", "ok", "declined"]
      ]).toContainEqual([codeOf(first), codeOf(second), await statusNow()])
      checkEverything(test)
      vi.setSystemTime(began)
      await test.forget()
    }
    expect(test.errors).toEqual([])
  })

  it("tells the app once that a request ran out, whoever saves it", async () => {
    const test = setup({}, { isShuffled: true }) as TestApp
    const { id: eventTypeId } = await openForBooking(test, { requiresConfirmation: true, confirmWithin: 60 })
    const { about } = await ask(test, eventTypeId, ten)
    await test.forget()
    vi.setSystemTime(at("2027-01-04T09:00"))
    const results = await Promise.allSettled([
      test.app.deliverEvents(),
      ...["a", "b", "c"].map(async (name) =>
        test.api.book({ eventTypeId, startTime: ten, name, email: `${name}@client.test` }, guest)
      )
    ])
    expect(results.slice(1).map(codeOf).sort()).toEqual(["TAKEN", "TAKEN", "ok"])
    expect(await test.sent("booking.declined")).toMatchObject([{ data: { booking: { id: about.bookingId } } }])
    checkEverything(test)
  })

  it("keeps a team's calendar right while requests are answered, moved, taken back and run out", async () => {
    const test = await setupTeam(undefined, {}, { isShuffled: true })
    const asks = { requiresConfirmation: true, confirmWithin: 60 }
    const eventTypeIds = [
      await openTeam(test, hostedBy("ann", "ben", "cat"), { availabilityMethod: "maxAvailability", ...asks }),
      await openTeam(test, hostedBy("ann", "ben"), { availabilityMethod: "collective", bufferAfter: 15, ...asks }),
      await openTeam(test, hostedBy("cat", "ben"), { availabilityMethod: "maxAvailability", durationMinutes: 45 })
    ]
    const booked: { bookingId: string; eventId: string; key: string }[] = []
    const pick = <Item>(list: readonly Item[]): Item => list[Math.floor(Math.random() * list.length)]!
    const anyTime = () =>
      new Date(at(`2027-01-0${pick([5, 6])}T09:00`).getTime() + Math.floor(Math.random() * 16) * halfHour)
    const book = async () => {
      const { booking, events, key } = await test.api.book(
        { eventTypeId: pick(eventTypeIds), startTime: anyTime(), ...visitor },
        guest
      )
      booked.push({ bookingId: booking.id, eventId: events[0]!.id, key: key ?? "" })
    }
    const decide = async (bookingId: string, status: "confirmed" | "declined") => {
      const { booking } = await test.api.getBooking({ bookingId })
      return booking.requestId && test.api.answerRequest({ bookingId, requestId: booking.requestId, status })
    }
    const change = async (): Promise<unknown> => {
      if (booked.length === 0) {
        return book()
      }
      const { bookingId, eventId, key } = pick(booked.slice(-8))
      const [startTime, hosts] = [anyTime(), hostedBy(pick(["ann", "ben", "cat"]))]
      return pick([
        async () => decide(bookingId, "confirmed"),
        async () => decide(bookingId, "confirmed"),
        async () => decide(bookingId, "declined"),
        async () => test.api.rescheduleBooking({ bookingId, eventId, key, startTime }, guest),
        async () => test.api.rescheduleBooking({ bookingId, eventId, startTime }),
        async () => test.api.cancelBooking({ bookingId, key }, guest),
        async () => test.api.cancelEvent({ eventId }),
        async () => test.api.requestReschedule({ bookingId, eventId, answer: pick(["yes", "no", "maybe"] as const) }),
        async () => test.api.updateEvent({ eventId, title: `Call ${Math.random()}` }),
        async () => test.api.updateEvent({ eventId, hosts }),
        async () => test.app.deliverEvents()
      ])()
    }
    const codes = new Set<string | undefined>()
    const over = new Set<string>()
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (let step = 0; step < 25; step += 1) {
          // Time goes on, so some requests run out while others are at work on them.
          vi.setSystemTime(Date.now() + Math.floor(Math.random() * 90_000))
          const [result] = await Promise.allSettled([Math.random() < 0.5 ? book() : change()])
          codes.add(codeOf(result))
          const answer = (result.status === "fulfilled" ? result.value : null) as { overlaps?: Overlap[] } | null
          answer?.overlaps?.forEach(({ forEventId }) => over.add(forEventId))
        }
      })
    )
    expect([...codes].filter((code) => !["ok", "TAKEN", "CLOSED", "CONFLICT"].includes(code ?? ""))).toEqual([])
    const putOn = { all: new Set(booked.map(({ eventId }) => eventId)), over }
    checkEverything(test, putOn)
    // Every request that's left runs out, and nothing holds anyone's time after it.
    await test.goTo(at("2027-01-08T12:00"))
    checkEverything(test, putOn)
    const statuses = await Promise.all(
      booked.map(async ({ bookingId }) => (await test.api.getBooking({ bookingId })).booking.status)
    )
    expect(statuses).not.toContain("pending")
    expect(new Set(statuses).size).toBe(3)
    expect(test.errors).toEqual([])
  })

  it("never has anyone in two places after 200 random bookings, moves and cancellations", async () => {
    const test = setup({}, { isShuffled: true })
    const eventTypes = [
      await openForBooking(test, { bufferAfter: 15 }),
      await openForBooking(test, { durationMinutes: 60, bufferBefore: 10 }),
      await openForBooking(test, { durationMinutes: 45 }, { hostId: "theo" })
    ]
    const booked: { bookingId: string; eventId: string; key: string }[] = []
    const pick = <Item>(list: readonly Item[]): Item => list[Math.floor(Math.random() * list.length)]!
    const anyTime = () =>
      new Date(at(`2027-01-0${pick([5, 6, 7])}T09:00`).getTime() + Math.floor(Math.random() * 16) * halfHour)
    const book = async () => {
      const { booking, events, key } = await test.api.book(
        { eventTypeId: pick(eventTypes).id, startTime: anyTime(), ...visitor },
        guest
      )
      booked.push({ bookingId: booking.id, eventId: events[0]!.id, key: key ?? "" })
    }
    const change = async (): Promise<unknown> => {
      if (booked.length === 0) {
        return book()
      }
      const { bookingId, eventId, key } = pick(booked)
      const startTime = anyTime()
      return pick([
        async () => test.api.rescheduleBooking({ bookingId, eventId, key, startTime }, guest),
        async () => test.api.cancelBooking({ bookingId, key }, guest),
        async () => test.api.requestReschedule({ bookingId, eventId, answer: pick(["yes", "no", "maybe"] as const) }),
        async () => test.api.answerBookingEvent({ bookingId, eventId, key, answer: "yes" }, guest),
        async () => test.api.updateEvent({ eventId, title: `Call ${Math.random()}` })
      ])()
    }
    const codes = new Set<string | undefined>()
    // Ten people who each go on at their own pace, so one can be held up while the others do several things.
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        for (let step = 0; step < 20; step += 1) {
          const [result] = await Promise.allSettled([Math.random() < 0.5 ? book() : change()])
          codes.add(codeOf(result))
        }
      })
    )
    expect([...codes].filter((code) => !["ok", "TAKEN", "CLOSED", "CONFLICT"].includes(code ?? ""))).toEqual([])
    expect(booked.length).toBeGreaterThan(20)
    checkEverything(test)
  })
})
