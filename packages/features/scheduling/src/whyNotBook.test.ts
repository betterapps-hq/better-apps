// What a page says about booking something, next to what the call then does. A button that's there has to work, and the
// reason it isn't has to be one that the call refuses for.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, guest, openForBooking, setup, stopTheClock, visit, visitor, type TestApp } from "../test/app.js"
import { chance, seedsFor, type Chance } from "../test/random.js"
import type { CannotBookReason, Viewer } from "./records.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Options = NonNullable<Parameters<typeof setup>[0]>
type Says = Pick<Viewer, "canBook" | "cannotBookReason" | "canJoinWaitlist">

const says = ({ canBook, cannotBookReason, canJoinWaitlist }: Viewer): Says => ({
  canBook,
  cannotBookReason,
  canJoinWaitlist
})
const no = (cannotBookReason: CannotBookReason, canJoinWaitlist = false): Says => ({
  canBook: false,
  cannotBookReason,
  canJoinWaitlist
})
const yes: Says = { canBook: true, cannotBookReason: null, canJoinWaitlist: false }

/** The code that the call refuses with for each reason. Someone who's in already gets the booking they have. */
const codes: Record<CannotBookReason, string | null> = {
  cancelled: "CONFLICT",
  alreadyBooked: null,
  bookedAsWhole: "CONFLICT",
  notAllowed: "FORBIDDEN",
  archived: "CLOSED",
  paused: "CLOSED",
  notOpenYet: "CLOSED",
  closed: "CLOSED",
  started: "CLOSED",
  ended: "CLOSED",
  full: "FULL"
}

/** The code a call is refused with, or `null` when it works. */
const codeOf = async (call: Promise<unknown>): Promise<string | null> =>
  call.then(
    () => null,
    (error: unknown) => (error instanceof Error && "code" in error ? String(error.code) : Promise.reject(error))
  )

const openMat = { title: "Open fencing", startTime: at("2027-01-11T18:00"), isPublic: true } satisfies NewEvent
const course = { ...openMat, title: "Epee, level 1", timeZone: "UTC", recurrence: "FREQ=WEEKLY;COUNT=4" }

function open(options: Options = {}) {
  const test = setup(options) as TestApp
  const maya = test.as("maya")
  const from = at("2027-01-01T00:00")
  return {
    test,
    maya,
    make: async (input: Partial<NewEvent> = {}) =>
      (await test.api.createEvent({ ...openMat, ...input }, maya)).event.id,
    repeat: async (input: Partial<NewEvent> = {}) =>
      (await test.api.createEvent({ ...course, ...input }, maya)).seriesId!,
    /** What someone's page of an event says. The list says the same, for whoever finds it there. */
    event: async (eventId: string, as: object = guest) => {
      const { viewer } = await test.api.getEvent({ eventId }, as)
      const list = { orgId: "acme", from, status: ["scheduled", "cancelled"] as const }
      const { events } = await test.api.listEvents(list, as)
      expect(events.find(({ id }) => id === eventId)?.viewer ?? viewer).toEqual(viewer)
      return says(viewer)
    },
    series: async (seriesId: string, as: object = guest) => {
      const { viewer } = await test.api.getSeries({ seriesId }, as)
      const list = { orgId: "acme", from, status: ["scheduled", "cancelled"] as const }
      const { series } = await test.api.listSeries(list, as)
      expect(series.find(({ id }) => id === seriesId)?.viewer ?? viewer).toEqual(viewer)
      return says(viewer)
    },
    eventType: async (eventTypeId: string, as: object = guest) => {
      const { viewer } = await test.api.getEventType({ eventTypeId }, as)
      const pages = await Promise.all(
        [false, true].map(async (isArchived) => test.api.listEventTypes({ orgId: "acme", isArchived }, as))
      )
      const listed = pages.flatMap(({ eventTypes }) => eventTypes).find(({ id }) => id === eventTypeId)
      expect(listed?.viewer ?? viewer).toEqual(viewer)
      return says(viewer)
    }
  }
}

describe("why someone can't book an event", () => {
  it("is that it's full, and whether they can wait", async () => {
    const { test, maya, make, event } = open()
    const [plain, waits] = [await make({ capacity: 1 }), await make({ capacity: 1, waitlist: { size: 1 } })]
    expect([await event(plain), await event(waits)]).toEqual([yes, yes])
    for (const eventId of [plain, waits]) {
      await test.api.book({ eventId, ...visitor }, guest)
    }
    expect([await event(plain), await event(waits)]).toEqual([no("full"), no("full", true)])
    await test.api.book({ eventId: waits, waitlist: true, name: "Lee", email: "lee@client.test" }, guest)
    expect(await event(waits)).toEqual(no("full"))
    // Its hosts are told the same, and can add someone past the seats.
    expect(await event(plain, maya)).toEqual(no("full"))
  })

  it("is when sign-up is open, which isn't for its hosts", async () => {
    const { maya, make, event } = open()
    const eventId = await make({
      opensAt: at("2027-01-05T09:00"),
      closesAt: at("2027-01-09T09:00"),
      minimumBookingNotice: 60
    })
    const late = await make({ minimumBookingNotice: 60 })
    const reasons: unknown[] = []
    for (const time of ["2027-01-04T09:00", "2027-01-05T09:00", "2027-01-09T09:00", "2027-01-11T18:00"]) {
      vi.setSystemTime(at(time))
      reasons.push([(await event(eventId)).cannotBookReason, (await event(eventId, maya)).cannotBookReason])
    }
    expect(reasons).toEqual([
      ["notOpenYet", null],
      [null, null],
      ["closed", null],
      // A host can still add someone who walks in.
      ["started", null]
    ])
    vi.setSystemTime(at("2027-01-11T17:00"))
    expect(await event(late)).toEqual(yes)
    vi.setSystemTime(at("2027-01-11T17:01"))
    expect(await event(late)).toEqual(no("closed"))
  })

  it("is what stays that way before what changes with the time and the seats", async () => {
    const { test, maya, make, event } = open({ canBook: ({ actor }) => actor?.userId !== "priya" })
    const eventId = await make({ capacity: 1 })
    const [theo, priya] = [test.as("theo"), test.as("priya")]
    expect([await event(eventId, theo), await event(eventId, priya)]).toEqual([yes, no("notAllowed")])
    await test.api.book({ eventId }, theo)
    expect([await event(eventId, theo), await event(eventId, priya)]).toEqual([no("alreadyBooked"), no("notAllowed")])
    await test.api.cancelEvent({ eventId }, maya)
    expect([await event(eventId, theo), await event(eventId, priya)]).toEqual([no("cancelled"), no("cancelled")])
  })

  it("isn't that someone was invited, who books to get their place", async () => {
    const { test, maya, make, event } = open()
    const eventId = await make({ opensAt: at("2027-01-10T09:00"), capacity: 1 })
    const theo = test.as("theo")
    expect(await event(eventId, theo)).toEqual(no("notOpenYet"))
    await test.api.invite({ eventId, people: [{ userId: "theo" }] }, maya)
    expect(await event(eventId, theo)).toEqual(yes)
    await test.api.book({ eventId, person: { name: "Lee" } }, maya)
    expect(await event(eventId, theo)).toEqual(no("full"))
  })

  it("is that it was cancelled for someone who was invited too, and booking gives them no place", async () => {
    const { test, maya, make, event } = open()
    const eventId = await make()
    const theo = test.as("theo")
    await test.api.invite({ eventId, people: [{ userId: "theo" }] }, maya)
    await test.api.cancelEvent({ eventId }, maya)
    expect(await event(eventId, theo)).toEqual(no("cancelled"))
    expect(await codeOf(test.api.book({ eventId }, theo))).toBe("CONFLICT")
    expect(await test.rows("scheduling.booking")).toHaveLength(1)
  })

  it("is nothing on a booking, which has nothing to book", async () => {
    const { test, make } = open()
    const eventId = await make()
    const { booking } = await test.api.book({ eventId }, test.as("theo"))
    const { viewer } = await test.api.getBooking({ bookingId: booking.id }, test.as("theo"))
    expect(says(viewer)).toEqual({ canBook: false, cannotBookReason: null, canJoinWaitlist: false })
  })
})

describe("why someone can't book a series", () => {
  it("is about all of it when it's booked as a whole, and its dates say so", async () => {
    const { test, maya, repeat, series, event } = open()
    const seriesId = await repeat({ bookedAsWhole: true, capacity: 1 })
    const { events } = await test.api.listEvents({ seriesId }, maya)
    expect([await series(seriesId), await event(events[1]!.id)]).toEqual([yes, no("bookedAsWhole")])
    await test.api.book({ seriesId }, test.as("theo"))
    expect(await series(seriesId, test.as("theo"))).toEqual(no("alreadyBooked"))
    expect(await event(events[1]!.id, test.as("theo"))).toEqual(no("alreadyBooked"))
    expect(await series(seriesId)).toEqual(no("full"))
    vi.setSystemTime(at("2027-01-11T18:00"))
    expect([await series(seriesId), await series(seriesId, maya)]).toEqual([no("started"), no("full")])
    vi.setSystemTime(at("2027-02-01T18:00"))
    expect([await series(seriesId), await series(seriesId, maya)]).toEqual([no("ended"), no("ended")])
  })

  it("is about its last date when it's booked by the date, and never the seats", async () => {
    const { test, maya, repeat, series } = open()
    const seriesId = await repeat({ capacity: 1, minimumBookingNotice: 60 })
    const theo = test.as("theo")
    await test.api.book({ seriesId }, theo)
    expect([await series(seriesId, theo), await series(seriesId)]).toEqual([no("alreadyBooked"), yes])
    // It's still about the dates they have once some of those are over.
    vi.setSystemTime(at("2027-01-20T18:00"))
    expect(await series(seriesId, theo)).toEqual(no("alreadyBooked"))
    vi.setSystemTime(at("2027-02-01T17:30"))
    expect([await series(seriesId), await series(seriesId, maya)]).toEqual([no("closed"), yes])
    vi.setSystemTime(at("2027-02-01T18:00"))
    expect([await series(seriesId), await series(seriesId, maya)]).toEqual([no("ended"), no("ended")])
  })

  it("is that it was cancelled, or that the app says no", async () => {
    const { test, maya, repeat, series } = open({ canBook: ({ actor }) => actor !== null })
    for (const bookedAsWhole of [true, false]) {
      const seriesId = await repeat({ bookedAsWhole })
      expect([await series(seriesId), await series(seriesId, test.as("theo"))]).toEqual([no("notAllowed"), yes])
      await test.api.cancelSeries({ seriesId }, maya)
      expect([await series(seriesId), await series(seriesId, maya)]).toEqual([no("cancelled"), no("cancelled")])
    }
  })
})

describe("why someone can't book an event type", () => {
  it("is that it's paused, archived, or not open to sign up", async () => {
    const { test, maya, eventType } = open()
    const { id: eventTypeId } = await openForBooking(test)
    const change = async (input: object) => {
      await test.api.updateEventType({ eventTypeId, ...input }, maya)
      return [await eventType(eventTypeId), await eventType(eventTypeId, maya)]
    }
    expect(await change({})).toEqual([yes, yes])
    expect(await change({ isPaused: true })).toEqual([no("paused"), no("paused")])
    expect(await change({ isArchived: true })).toEqual([no("archived"), no("archived")])
    expect(await change({ isPaused: false, isArchived: false })).toEqual([yes, yes])
    expect(await change({ opensAt: at("2027-01-05T09:00") })).toEqual([no("notOpenYet"), yes])
    expect(await change({ opensAt: null, closesAt: at("2027-01-04T08:00") })).toEqual([no("closed"), yes])
  })

  it("is the same in a list as on its own page, also with a link", async () => {
    const { test, eventType } = open({
      canBook: ({ actor }) => actor !== null,
      canBookWhenShared: ({ share }) => share.metadata?.["canBook"] === true
    })
    const ids: string[] = []
    for (const title of ["Foil", "Sabre", "Epee"]) {
      ids.push((await openForBooking(test, { title })).id)
    }
    const link = (subjectId: string, canBook: boolean) => ({ subjectType: "scheduling.eventType", subjectId, canBook })
    const request = { request: visit([link(ids[1]!, true), link(ids[2]!, false)]) }
    expect(await Promise.all(ids.map(async (id) => eventType(id, request)))).toEqual([
      no("notAllowed"),
      yes,
      no("notAllowed")
    ])
    const { eventTypes } = await test.api.listEventTypes({}, test.as("maya"))
    expect(eventTypes.map(({ viewer }) => [viewer.role, viewer.canManage, viewer.canBook])).toEqual(
      ids.map(() => ["host", true, true])
    )
  })
})

/** Something with random settings, people and dates, and a moment to look at it. */
async function someBooking({ pick, isLikely }: Chance, { test, maya, make, repeat }: ReturnType<typeof open>) {
  const settings = {
    capacity: pick([1, 1, 5]),
    opensAt: pick([null, null, at("2027-01-06T00:00"), at("2027-01-13T00:00")]),
    closesAt: pick([null, null, at("2027-01-14T00:00"), at("2027-01-30T00:00")]),
    minimumBookingNotice: pick([0, 24 * 60]),
    waitlist: pick([null, { size: 1 }])
  }
  const kind = pick(["event", "date", "whole", "dateOfWhole"])
  const isWhole = kind === "whole" || kind === "dateOfWhole"
  const seriesId = kind === "event" ? null : await repeat({ ...settings, bookedAsWhole: isWhole })
  const eventId = seriesId ? (await test.api.listEvents({ seriesId }, maya)).events[0]!.id : await make(settings)
  // What people have in it, they have in all of a series that's booked as a whole.
  const has = isWhole ? { seriesId: seriesId! } : { eventId }
  const people = [{ userId: "theo" }]
  if (isLikely(0.3)) {
    await (isWhole
      ? test.api.inviteToSeries({ seriesId: seriesId!, people }, maya)
      : test.api.invite({ eventId, people }, maya))
  }
  if (isLikely(0.5)) {
    await test.api.book({ ...has, person: { name: "Lee" } }, maya)
  }
  if (isLikely(0.25)) {
    await test.api.book({ ...has, person: { userId: "theo" }, allowConflicts: true }, maya)
  }
  if (isLikely(0.15)) {
    await (isWhole ? test.api.cancelSeries({ seriesId: seriesId! }, maya) : test.api.cancelEvent({ eventId }, maya))
  }
  const time = pick(["2027-01-04T09:00", "2027-01-08T00:00", "2027-01-11T18:00", "2027-02-02T00:00"])
  const target = kind === "whole" ? { seriesId: seriesId! } : { eventId, seriesId: undefined }
  return { kind, settings, time, target }
}

describe("a page and the call behind its button", () => {
  const { first, seeds } = seedsFor(4)
  it.each(Array.from({ length: seeds }, (_, index) => first + index))(
    "say the same about anything, for anyone (seed %i)",
    async (seed) => {
      const random = chance(seed)
      const opened = open({ canBook: ({ actor }) => actor?.userId !== "priya" })
      const { test, event, series } = opened
      const found = new Set<string>()
      for (let round = 0; round < 25; round += 1) {
        vi.setSystemTime(at("2027-01-04T08:00"))
        const { target, time, ...about } = await someBooking(random, opened)
        vi.setSystemTime(at(time))
        for (const name of ["theo", "priya", "guest"]) {
          const as = name === "guest" ? guest : test.as(name)
          const typed = name === "guest" ? { name: "Vic", email: `vic${round}@client.test` } : {}
          const viewer = await (target.seriesId === undefined ? event(target.eventId, as) : series(target.seriesId, as))
          const code = await codeOf(test.api.book({ ...target, ...typed }, as))
          const { cannotBookReason: reason } = viewer
          // The call first says that someone isn't let in at all, and that one date can't be booked alone.
          const isInAll = about.kind === "dateOfWhole" && reason === "alreadyBooked"
          const [because] = [...(name === "priya" ? ["notAllowed" as const] : []), isInAll ? "bookedAsWhole" : reason]
          const here = { round, name, time, ...about, viewer }
          expect({ ...here, code }).toEqual({ ...here, code: because ? codes[because] : null })
          expect(viewer.canBook).toBe(reason === null)
          found.add(reason ?? "yes")
        }
      }
      expect(found.size).toBeGreaterThan(6)
    }
  )
})
