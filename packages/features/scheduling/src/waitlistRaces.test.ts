// What people do at the same moment to something with a waitlist, with the reads and writes of each mixed up at random.
// Whatever comes first, nobody waits while there's a seat, nobody is skipped, and everyone hears once about their
// place.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, guest, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything, tables, type Place } from "../test/check.js"
import { isSqlite } from "../test/databases.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Joined = Awaited<ReturnType<TestApp["api"]["book"]>>
type Row = Pick<Place, "status" | "waitNumber">
type Has = { name: string; status: string; turn: number | null }

const kinds = ["one event", "a series by the date", "a series as a whole"] as const
type Kind = (typeof kinds)[number]

const minute = 60_000
const startTime = at("2027-01-05T18:00")

const codeOf = (result: PromiseSettledResult<unknown>) =>
  result.status === "fulfilled" ? "ok" : (result.reason as { code?: string }).code

/** Does several things at once, and returns how each went. */
const atOnce = async (calls: readonly (() => Promise<unknown>)[]) =>
  (await Promise.allSettled(calls.map(async (call) => call()))).map(codeOf)

const typed = (name: string | number) => ({ name: `P${name}`, email: `p${name}@client.test` })
const listOf = <Item>(count: number, make: (index: number) => Item) => Array.from({ length: count }, (_, i) => make(i))
const shuffled = <Item>(items: readonly Item[]) =>
  items
    .map((item) => ({ item, order: Math.random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item)

/** Plays something a few times, since what's mixed up at random goes another way each time. */
const repeated = (scene: (kind: Kind, round: number) => Promise<void>) => async (kind: Kind) => {
  for (let round = 0; round < Number(process.env["ROUNDS"] ?? 3); round += 1) {
    await scene(kind, round)
  }
}

/** Something on Tuesday at 18:00, or on three Tuesdays, with one seat unless it says so. */
async function open(kind: Kind, settings: Partial<NewEvent> = {}, limits: { rowsPerChange?: number } = {}) {
  vi.setSystemTime(at("2027-01-04T08:00"))
  const test = setup({ limits }, { isShuffled: true })
  const maya = test.as("maya")
  const isOne = kind === "one event"
  const isWhole = kind === "a series as a whole"
  const { event, seriesId } = await test.api.createEvent(
    {
      title: "Epee",
      startTime,
      durationMinutes: 60,
      timeZone: "UTC",
      isPublic: true,
      capacity: 1,
      waitlist: {},
      ...(isOne ? {} : { recurrence: "FREQ=WEEKLY;COUNT=3", bookedAsWhole: isWhole }),
      ...settings
    },
    maya
  )
  const ref = isOne ? { eventId: event.id } : { seriesId: seriesId! }
  /** Lets everything that was sent arrive, and what that sends. */
  const settle = async () => {
    for (let run = 0; run < 12; run += 1) {
      await test.app.deliverEvents()
    }
    expect(test.errors).toEqual([])
  }
  const dates = async () =>
    isOne ? [event] : (await test.api.listEvents({ seriesId: seriesId!, limit: 10 }, maya)).events
  const refOf = ({ booking, key }: Joined) => ({ bookingId: booking.id, key: key! })
  /** What everyone has on a date, or in the series as a whole. */
  const has = async (eventId = event.id): Promise<Has[]> => {
    const { bookings, places } = await tables(test)
    const rows: (Row & { bookingId: string | null })[] = isWhole
      ? bookings.map(({ id, status, waitNumber }) => ({ bookingId: id, status: status ?? "", waitNumber }))
      : places.filter((row) => row.eventId === eventId && row.role === "attendee")
    return rows.map(({ bookingId, status, waitNumber }) => ({
      name: bookings.find(({ id }) => id === bookingId)!.name!,
      status,
      turn: waitNumber
    }))
  }
  const namesWith = async (status: string, eventId?: string) =>
    (await has(eventId))
      .filter((one) => one.status === status)
      .map(({ name }) => name)
      .sort()
  /** Nothing goes wrong, whatever came first, and whoever waits came after everyone who waited and has a place now. */
  const check = async ({ isCrowded = false } = {}) => {
    const all = new Set((await tables(test)).events.map(({ id }) => id))
    await checkEverything(test, { all, over: all, crowded: isCrowded ? all : new Set() }, { isPassedOn: true })
    const turnsOf = (status: string, theirs: readonly Has[]) =>
      theirs.flatMap((one) => (one.status === status && one.turn !== null ? [one.turn] : []))
    for (const { id } of isCrowded ? [] : await dates()) {
      const theirs = await has(id)
      const last = Math.max(0, ...turnsOf("confirmed", theirs))
      expect(last).toBeLessThanOrEqual(Math.min(Infinity, ...turnsOf("waitlisted", theirs)))
    }
  }
  /** How often each person heard that they have a place on a date, or in the series. */
  const heard = async (name?: string) => {
    const counts = new Map<string, number>()
    for (const { data } of await test.sent("booking.confirmed")) {
      const { booking, events } = data as { booking: { name: string }; events: { id: string }[] }
      for (const { id } of isWhole ? events.slice(0, 1) : events) {
        const key = `${booking.name} ${isWhole ? "" : id}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
    return [...counts].filter(([key]) => name === undefined || key.startsWith(`${name} `)).map(([, times]) => times)
  }
  await settle()
  return {
    test,
    maya,
    ref,
    eventId: event.id,
    dates,
    settle,
    has,
    namesWith,
    check,
    heard,
    join: async (name: string | number, more: object = {}) =>
      test.api.book({ ...ref, ...typed(name), waitlist: true, ...more }, guest),
    leave: async (joined: Joined) => test.api.cancelBooking(refOf(joined), guest),
    answer: async (joined: Joined, answer: "yes" | "no") =>
      test.api.answerInvitation({ ...refOf(joined), answer }, guest),
    promote: async ({ booking }: Joined) => test.api.promoteBooking({ bookingId: booking.id }, maya),
    update: async (change: Omit<Parameters<TestApp["api"]["updateSeries"]>[0], "seriesId">) =>
      "eventId" in ref
        ? test.api.updateEvent(
            { eventId: ref.eventId, ...change } as Parameters<TestApp["api"]["updateEvent"]>[0],
            maya
          )
        : test.api.updateSeries({ seriesId: ref.seriesId, ...change }, maya)
  }
}

describe.each(kinds)("at the same moment, on the waitlist of %s", (kind) => {
  it("a crowd joins and leaves, and the seats go to those who came first", { timeout: 60_000 }, async () => {
    // A change gives up after ten seconds, which a crowd can take on a database that isn't in memory.
    const [leaving, joining] = isSqlite ? [25, 40] : [13, 15]
    const { settle, join, leave, dates, namesWith, check, heard } = await open(kind, { capacity: 12 })
    const early: Joined[] = []
    for (const index of listOf(40, (i) => i)) {
      early.push(await join(`early${index}`))
    }
    const gone = shuffled(early).slice(0, leaving)
    const results = await atOnce(
      shuffled([...gone.map((one) => async () => leave(one)), ...listOf(joining, (i) => async () => join(`late${i}`))])
    )
    expect(new Set(results)).toEqual(new Set(["ok"]))
    await settle()
    for (const { id } of await dates()) {
      expect([(await namesWith("confirmed", id)).length, (await namesWith("waitlisted", id)).length]).toEqual([
        12,
        40 - leaving + joining - 12
      ])
    }
    await check()
    expect(new Set(await heard())).toEqual(new Set([1]))
  })

  it("places are given away a few at a time while people leave and join", { timeout: 60_000 }, async () =>
    repeated(async () => {
      const { settle, join, leave, update, dates, namesWith, check, heard } = await open(
        kind,
        {},
        { rowsPerChange: 12 }
      )
      const people: Joined[] = []
      for (const index of listOf(24, (i) => i)) {
        people.push(await join(index))
      }
      const gone = shuffled(people.slice(1, 12)).slice(0, 6)
      const results = await atOnce([
        async () => update({ capacity: 8 }),
        // One after the other, so some of them come between two parts.
        async () => {
          for (const one of gone) {
            await leave(one)
          }
        },
        async () => {
          for (const index of listOf(3, (i) => i)) {
            await join(`late${index}`)
          }
        }
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      for (const { id } of await dates()) {
        expect([(await namesWith("confirmed", id)).length, (await namesWith("waitlisted", id)).length]).toEqual([
          8,
          24 - 6 + 3 - 8
        ])
      }
      await check()
      expect(new Set(await heard())).toEqual(new Set([1]))
    })(kind)
  )

  it("a host adds seats while people join and leave", async () =>
    repeated(async (_, round) => {
      const { settle, join, leave, update, dates, namesWith, check, heard } = await open(kind)
      const first = await join("first")
      const waiting = [await join("a"), await join("b"), await join("c")]
      const results = await atOnce(
        shuffled([
          async () => update({ capacity: 3 + round }),
          async () => leave(first),
          async () => leave(waiting[1]!),
          ...listOf(4, (i) => async () => join(i))
        ])
      )
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      for (const { id } of await dates()) {
        expect(await namesWith("confirmed", id)).toHaveLength(Math.min(3 + round, 6))
        expect(await namesWith("confirmed", id)).toEqual(expect.arrayContaining(["Pa", "Pc"]))
      }
      await check()
      expect(new Set(await heard())).toEqual(new Set([1]))
    })(kind))

  it("a host promotes someone while the seat that opens is given away", async () =>
    repeated(async () => {
      const { settle, join, leave, promote, namesWith, check, heard } = await open(kind)
      const [first, second, third] = [await join("first"), await join("second"), await join("third")]
      const results = await atOnce([
        async () => leave(first),
        async () => promote(third),
        async () => join("new"),
        async () => promote(second)
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      expect(await namesWith("confirmed")).toEqual(["Psecond", "Pthird"])
      expect(await namesWith("waitlisted")).toEqual(["Pnew"])
      await check({ isCrowded: true })
      expect(new Set(await heard())).toEqual(new Set([1]))
    })(kind))

  it("a held place has run out, and its timer, a late yes and someone new all come at once", async () =>
    repeated(async () => {
      const { test, settle, join, leave, answer, namesWith, check } = await open(kind, {
        waitlist: { mustConfirm: true, confirmWithin: 10 }
      })
      const [first, second] = [await join("first"), await join("second"), await join("third")]
      await leave(first)
      expect(await namesWith("offered")).toEqual(["Psecond"])
      vi.setSystemTime(Date.now() + 10 * minute)
      const results = await atOnce(
        shuffled([
          async () => answer(second, "yes"),
          async () => test.app.deliverEvents(),
          async () => join("new"),
          async () => join("other")
        ])
      )
      expect(results.filter((code) => code === "ok")).toHaveLength(3)
      expect(results.filter((code) => code === "CLOSED" || code === "CONFLICT")).toHaveLength(1)
      await settle()
      expect(await namesWith("offered")).toEqual(["Pthird"])
      expect(await namesWith("waitlisted")).toEqual(["Pnew", "Pother"])
      expect(await namesWith("cancelled")).toEqual(["Pfirst", "Psecond"])
      await check()
    })(kind))

  it("someone says yes twice to a held place while it's taken back, or while the time moves", async () =>
    repeated(async (_, round) => {
      const { settle, join, leave, answer, update, namesWith, check, heard } = await open(kind, {
        waitlist: { mustConfirm: true, confirmWithin: 60 }
      })
      const [first, second] = [await join("first"), await join("second"), await join("third")]
      await leave(first)
      const [yes, again] = await atOnce([
        async () => answer(second, "yes"),
        async () => answer(second, "yes"),
        async () =>
          round % 2 === 0
            ? update({ waitlist: null })
            : update({ startTime: new Date(startTime.getTime() + 60 * minute) })
      ])
      await settle()
      const isIn = yes === "ok" || again === "ok"
      expect(await namesWith("confirmed")).toEqual(isIn ? ["Psecond"] : [])
      expect(await heard("Psecond")).toEqual(isIn ? listOf(kind === "a series by the date" ? 3 : 1, () => 1) : [])
      await check()
    })(kind))

  it("a host adds someone to what's full while a seat goes to someone who waits", async () =>
    repeated(async () => {
      const { test, maya, ref, settle, join, leave, namesWith, check } = await open(kind)
      const first = await join("first")
      await join("second")
      await join("third")
      const results = await atOnce([
        async () => leave(first),
        async () => test.api.book({ ...ref, person: { name: "Pguest" }, allowConflicts: true }, maya),
        async () => join("new")
      ])
      expect(new Set(results)).toEqual(new Set(["ok"]))
      await settle()
      const confirmed = await namesWith("confirmed")
      // The guest took the seat, or came on top of the one that Second got first.
      expect([["Pguest"], ["Pguest", "Psecond"]]).toContainEqual(confirmed)
      expect(await namesWith("waitlisted")).toEqual(
        confirmed.length === 1 ? ["Pnew", "Psecond", "Pthird"] : ["Pnew", "Pthird"]
      )
      await check({ isCrowded: true })
    })(kind))

  it("it's right after a rush of everything there is to do", { timeout: 60_000 }, async () => {
    const { test, maya, settle, join, leave, answer, promote, update, dates } = await open(kind, {
      capacity: 4,
      waitlist: { mustConfirm: true, confirmWithin: 30 }
    })
    const joined: Joined[] = []
    const anyone = () => joined[Math.floor(Math.random() * joined.length)]!
    const wanted = new Set(["ok", "FULL", "CONFLICT", "CLOSED", "NOT_FOUND", "INVALID_INPUT"])
    let people = 0
    for (let round = 0; round < 6; round += 1) {
      const enter = async () => {
        joined.push(await join((people += 1)))
      }
      if (round === 0) {
        await atOnce(listOf(8, () => enter))
      }
      const [date] = await dates()
      const results = await atOnce(
        shuffled([
          ...listOf(4, () => enter),
          ...listOf(3, () => async () => leave(anyone())),
          ...listOf(4, () => async () => answer(anyone(), "yes")),
          async () => answer(anyone(), "no"),
          async () => promote(anyone()),
          async () => update({ capacity: 3 + (round % 4) }),
          async () => update({ waitlist: { mustConfirm: round % 2 === 0, confirmWithin: 30 } }),
          async () => update({ requiresConfirmation: round % 3 === 0 }),
          async () => test.api.updateEvent({ eventId: date!.id, durationMinutes: 45 + round }, maya),
          async () => test.app.deliverEvents()
        ])
      )
      expect(results.filter((code) => !wanted.has(code ?? ""))).toEqual([])
      expect(results.filter((code) => code === "ok").length).toBeGreaterThan(6)
      await settle()
      const all = new Set((await tables(test)).events.map(({ id }) => id))
      await checkEverything(test, { all, over: all, crowded: all }, { isPassedOn: true })
      vi.setSystemTime(Date.now() + 20 * minute)
      await settle()
    }
  })
})
