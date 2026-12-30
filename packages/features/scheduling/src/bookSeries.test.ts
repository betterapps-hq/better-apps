// Booking all of a series, moving to another of its dates, and giving up the rest.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  at,
  guest,
  limitQueries,
  refusal,
  setup,
  setupTeam,
  stopTheClock,
  visit,
  visitor,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Booked = Awaited<ReturnType<TestApp["api"]["book"]>>

const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

const mondays: NewEvent = {
  title: "Beginner epee",
  startTime: at("2027-01-11T18:00"),
  durationMinutes: 60,
  timeZone: "UTC",
  recurrence: "FREQ=WEEKLY;COUNT=6",
  isPublic: true,
  capacity: 3
}

async function open(
  input: Partial<NewEvent> = {},
  options: Parameters<typeof setup>[0] = {},
  extra: Parameters<typeof setup>[1] = {}
) {
  const test = setup(options, extra) as TestApp
  const maya = test.as("maya")
  const seriesId = (await test.api.createEvent({ ...mondays, ...input }, maya)).seriesId!
  const { events } = await test.api.listEvents({ seriesId, limit: 100 }, maya)
  const ids = events.map(({ id }) => id)
  await test.forget()
  const join = async (name: string, more: object = {}) => test.api.book({ seriesId, ...typed(name), ...more }, guest)
  return { test, maya, seriesId, ids, join }
}

const datesOf = ({ events }: Pick<Booked, "events">) => events.map(({ id }) => id)
const refOf = ({ booking, key }: Booked) => ({ bookingId: booking.id, key: key ?? "" })

/** What someone is told about dates that can't be booked. */
const issuesOf = async (call: Promise<unknown>) =>
  call.then(
    () => [],
    (error: { issues?: { path?: unknown; message: string }[] }) => error.issues?.map(({ path }) => path)
  )

describe("booking every date of a series", () => {
  it("makes one booking with all of them, and one message", async () => {
    const { test, seriesId, ids, join } = await open()
    const booked = await join("Bo")
    expect(booked.booking).toMatchObject({ status: "confirmed", name: "Bo", requestId: null })
    expect(datesOf(booked)).toEqual(ids)
    expect(booked.events.every(({ status, coming }) => status === "confirmed" && coming === 1)).toBe(true)
    const sent = await test.sent()
    expect(sent).toMatchObject([{ type: "booking.confirmed", data: { booking: { id: booked.booking.id } } }])
    expect((sent[0]!.data as { events: { id: string }[] }).events.map(({ id }) => id)).toEqual(ids)
    const { counts } = await test.api.listAttendees({ eventId: ids[5]! }, test.as("maya"))
    expect(counts!.status).toMatchObject({ confirmed: 1 })
    expect((await test.api.getSeries({ seriesId }, guest)).series.id).toBe(seriesId)
    await checkEverything(test)
  })

  it("starts with the next one, once it's under way", async () => {
    const { test, ids, join } = await open()
    vi.setSystemTime(at("2027-01-18T18:00"))
    expect(datesOf(await join("Bo"))).toEqual(ids.slice(2))
    vi.setSystemTime(at("2027-02-15T18:00"))
    expect(await refusal(join("Lee"))).toBe("CLOSED")
    await checkEverything(test)
  })

  it("is all or nothing, and says which dates are taken", async () => {
    const { test, ids, join } = await open({ capacity: 1 })
    for (const eventId of [ids[1]!, ids[4]!]) {
      await test.api.book({ eventId, ...typed("Ann") }, guest)
    }
    await test.forget()
    expect(await refusal(join("Bo"))).toBe("FULL")
    expect(await issuesOf(join("Bo"))).toEqual([[ids[1]], [ids[4]]])
    expect(await test.sent()).toEqual([])
    const booked = await join("Bo", { skipTaken: true })
    expect(datesOf(booked)).toEqual([0, 2, 3, 5].map((index) => ids[index]))
    // Now there's nothing left at all.
    expect(await refusal(join("Lee", { skipTaken: true }))).toBe("FULL")
    await checkEverything(test)
  })

  it("lets a host add someone past the seats", async () => {
    const { test, maya, seriesId, ids, join } = await open({ capacity: 1 })
    await join("Ann")
    const input = { seriesId, person: { name: "Bo" } }
    expect(await refusal(test.api.book(input, maya))).toBe("FULL")
    const booked = await test.api.book({ ...input, allowConflicts: true }, maya)
    expect(datesOf(booked)).toEqual(ids)
    expect(await refusal(join("Lee", { allowConflicts: true }))).toBe("FORBIDDEN")
    expect(await refusal(test.api.book({ ...input, allowConflicts: true }, test.as("priya")))).toBe("FORBIDDEN")
  })

  it("leaves the dates that someone has already", async () => {
    const { test, seriesId, ids } = await open()
    const theo = test.as("theo")
    const first = await test.api.book({ eventId: ids[2]! }, theo)
    const all = await test.api.book({ seriesId }, theo)
    expect(all.booking.id).not.toBe(first.booking.id)
    expect(datesOf(all)).toEqual(ids.filter((id) => id !== ids[2]))
    // Once they have them all, asking again changes nothing.
    await test.forget()
    const again = await test.api.book({ seriesId }, theo)
    expect([first.booking.id, all.booking.id]).toContain(again.booking.id)
    expect(await test.sent()).toEqual([])
    await checkEverything(test)
  })

  it("counts as a yes where they were invited", async () => {
    const { test, maya, seriesId, ids } = await open()
    const { bookings } = await test.api.invite({ eventId: ids[0]!, people: [{ userId: "theo" }] }, maya)
    const all = await test.api.book({ seriesId }, test.as("theo"))
    expect(datesOf(all)).toEqual(ids.slice(1))
    const { events } = await test.api.getBooking({ bookingId: bookings[0]!.id }, test.as("theo"))
    expect(events).toMatchObject([{ id: ids[0], status: "confirmed", coming: 1 }])
    await checkEverything(test)
  })

  it("asks once for all the dates that need a yes, and one answer counts for all", async () => {
    const { test, maya, seriesId, ids } = await open({ requiresConfirmation: true, confirmWithin: 24 * 60 })
    const booked = await test.api.book({ seriesId }, test.as("theo"))
    expect(booked.booking.status).toBe("pending")
    const { requestId } = booked.booking
    expect(requestId).not.toBeNull()
    expect((await test.sent()).map(({ type }) => type)).toEqual(["booking.requested"])
    const answer = { bookingId: booked.booking.id, requestId: requestId!, status: "confirmed" as const }
    const answered = await test.api.answerRequest(answer, maya)
    expect(answered.events.map(({ id, status }) => [id, status])).toEqual(ids.map((id) => [id, "confirmed"]))
    expect((await test.sent("booking.confirmed")).length).toBe(1)
    await checkEverything(test)
  })

  it("frees every date that nobody said yes to in time", async () => {
    const { test, ids, join } = await open({ requiresConfirmation: true, confirmWithin: 60, capacity: 1 })
    const booked = await join("Bo")
    await test.goTo(at("2027-01-04T09:00"))
    const after = await test.api.getBooking(refOf(booked), guest)
    expect(after.booking.status).toBe("declined")
    expect(after.events.every(({ status, endedBy }) => status === "declined" && endedBy?.rule === "noAnswer")).toBe(
      true
    )
    expect(datesOf(await join("Lee"))).toEqual(ids)
    await checkEverything(test)
  })

  it("holds each date to its own rules", async () => {
    const { test, maya, ids, join } = await open()
    await test.api.updateEvent({ eventId: ids[3]!, closesAt: at("2027-01-04T07:00") }, maya)
    expect(await issuesOf(join("Bo"))).toEqual([[ids[3]]])
    expect(datesOf(await join("Bo", { skipTaken: true }))).toEqual(ids.filter((id) => id !== ids[3]))
  })

  it("leaves out a date they can't see, and doesn't mention it", async () => {
    const { test, maya, ids, join } = await open()
    await test.api.updateEvent({ eventId: ids[0]!, isPublic: false }, maya)
    expect(datesOf(await join("Bo"))).toEqual(ids.slice(1))
    await checkEverything(test)
  })

  it("is for all of a private series with a link to it, when the app's rule lets them book", async () => {
    const { test, seriesId, ids, join } = await open(
      { isPublic: false },
      {
        canBookWhenShared: ({ share, series }) =>
          (share.metadata as { canBook: boolean }).canBook && series?.title === mondays.title
      }
    )
    expect(await refusal(join("Bo"))).toBe("UNAUTHENTICATED")
    const withLink = async (canBook: boolean) => {
      const links = [{ subjectType: "scheduling.series", subjectId: seriesId, canBook }]
      return test.api.book({ seriesId, ...typed("Bo") }, { request: visit(links) })
    }
    expect(await refusal(withLink(false))).toBe("UNAUTHENTICATED")
    expect(datesOf(await withLink(true))).toEqual(ids)
    await checkEverything(test)
  })

  it("books once with one key, also sent twice at once", async () => {
    const { test, ids, join } = await open({ capacity: 1 })
    const key = { idempotencyKey: "a-key-of-its-own" }
    const [first, second] = await Promise.all([join("Bo", key), join("Bo", key)])
    expect(first.booking.id).toBe(second.booking.id)
    expect(datesOf(await join("Bo", key))).toEqual(ids)
    expect((await test.sent("booking.confirmed")).length).toBe(1)
    expect(await refusal(join("Lee", key))).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("never has more people than seats when several book at once", async () => {
    const { test, ids, join } = await open({ capacity: 3 }, {}, { isShuffled: true })
    const single = async (index: number) =>
      test.api.book({ eventId: ids[index % ids.length]!, ...typed(`One${index}`) }, guest)
    const answers = await Promise.allSettled([
      ...Array.from({ length: 5 }, async (_, index) => join(`All${index}`)),
      ...Array.from({ length: 6 }, async (_, index) => single(index))
    ])
    expect(answers.filter(({ status }) => status === "fulfilled").length).toBeGreaterThanOrEqual(3)
    const { events } = await test.api.listEvents({ limit: 100 }, test.as("maya"))
    expect(Math.max(...events.map(({ coming }) => coming))).toBeLessThanOrEqual(3)
    await checkEverything(test)
  })

  it("refuses what doesn't go with a whole series", async () => {
    const { test, seriesId, ids, join } = await open()
    const wrong = async (more: object) => refusal(join("Bo", more))
    expect(await wrong({ eventId: ids[0] })).toBe("INVALID_INPUT")
    expect(await wrong({ startTime: mondays.startTime })).toBe("INVALID_INPUT")
    expect(await wrong({ hostId: "maya" })).toBe("INVALID_INPUT")
    expect(await wrong({ attendeeIds: ["theo"] })).toBe("INVALID_INPUT")
    expect(await refusal(test.api.book({ seriesId: "nope", ...typed("Bo") }, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(test.api.book({ seriesId, person: { name: "Lee" } }, test.as("theo")))).toBe("FORBIDDEN")
  })

  it("asks the app's own rule about each date", async () => {
    const seen: string[] = []
    const { test, seriesId, ids } = await open(
      {},
      {
        canBook: ({ event }) => {
          seen.push(...(event?.id ? [event.id] : []))
          return event?.startTime.getTime() !== at("2027-01-25T18:00").getTime()
        }
      }
    )
    const theo = test.as("theo")
    expect(await issuesOf(test.api.book({ seriesId }, theo))).toEqual([[ids[2]]])
    expect(new Set(seen)).toEqual(new Set(ids))
    expect(datesOf(await test.api.book({ seriesId, skipTaken: true }, theo))).toHaveLength(5)
  })

  it("is refused when the app's rule says no to the series, though each date can still be booked", async () => {
    const { test, seriesId, ids } = await open({}, { canBook: ({ series }) => !series })
    const theo = test.as("theo")
    expect((await test.api.getSeries({ seriesId }, theo)).viewer.canBook).toBe(false)
    expect(await refusal(test.api.book({ seriesId }, theo))).toBe("FORBIDDEN")
    expect(await refusal(test.api.book({ seriesId, skipTaken: true }, theo))).toBe("FORBIDDEN")
    expect(datesOf(await test.api.book({ eventId: ids[0]! }, theo))).toEqual([ids[0]])
    // Hosts and managers aren't asked about.
    expect(datesOf(await test.api.book({ seriesId, person: { name: "Lee" } }, test.as("maya")))).toEqual(ids)
  })

  it("takes a year of days within what Cloudflare D1 allows", async () => {
    const { test, seriesId } = await open({ recurrence: "FREQ=DAILY;COUNT=365" })
    const counted = limitQueries(test.database, 50)
    const { result, queries } = await counted(async () => test.api.book({ seriesId }, test.as("theo")))
    expect(result.events).toHaveLength(365)
    expect(queries).toBeLessThanOrEqual(50)
    const later = { bookingId: result.booking.id, fromEventId: result.events[100]!.id }
    const cancelled = await counted(async () => test.api.cancelBooking(later, test.as("theo")))
    expect(cancelled.result.events.filter(({ status }) => status === "confirmed")).toHaveLength(100)
    await checkEverything(test)
  }, 240_000)
})

describe("moving to another date of the series", () => {
  it("frees the old date and takes the new one, on the same booking", async () => {
    const { test, ids, join } = await open()
    const booked = await test.api.book({ eventId: ids[0]!, ...typed("Bo") }, guest)
    await join("Lee")
    await test.forget()
    const move = { ...refOf(booked), eventId: ids[0]!, toEventId: ids[3]!, reason: "Away" }
    const moved = await test.api.rescheduleBooking(move, guest)
    expect(moved.booking.id).toBe(booked.booking.id)
    expect(moved.events).toMatchObject([{ id: ids[3], status: "confirmed", coming: 2 }])
    const sent = await test.sent()
    expect(sent.map(({ type }) => type).sort()).toEqual(["booking.rescheduled", "booking.updated"])
    const was = { previousEventId: ids[0], previousStartTime: "2027-01-11T18:00:00.000Z" }
    expect(sent.find(({ type }) => type === "booking.rescheduled")).toMatchObject({
      data: { events: [{ id: ids[3], ...was }], reason: "Away" }
    })
    // Sent again, nothing changes.
    await test.forget()
    expect(datesOf(await test.api.rescheduleBooking(move, guest))).toEqual([ids[3]])
    expect(await test.sent()).toEqual([])
    await checkEverything(test)
  })

  it("keeps the dates in order, and can go back", async () => {
    const { test, seriesId, ids } = await open()
    const theo = test.as("theo")
    const { booking } = await test.api.book({ seriesId }, theo)
    await test.api.cancelBookingEvent({ bookingId: booking.id, eventId: ids[4]! }, theo)
    const move = async (eventId: string, toEventId: string) =>
      test.api.rescheduleBooking({ bookingId: booking.id, eventId, toEventId }, theo)
    const moved = await move(ids[1]!, ids[4]!)
    expect(datesOf(moved)).toEqual([ids[0], ids[2], ids[3], ids[4], ids[5]])
    expect(moved.events.every(({ status }) => status === "confirmed")).toBe(true)
    expect(datesOf(await move(ids[4]!, ids[1]!))).toEqual([ids[0], ids[1], ids[2], ids[3], ids[5]])
    expect(await refusal(move(ids[0]!, ids[2]!))).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("is held to the seats and the rules of that date", async () => {
    const { test, maya, ids } = await open({ capacity: 1 })
    const booked = await test.api.book({ eventId: ids[0]!, ...typed("Bo") }, guest)
    await test.api.book({ eventId: ids[1]!, ...typed("Lee") }, guest)
    await test.api.updateEvent({ eventId: ids[2]!, closesAt: at("2027-01-04T07:00") }, maya)
    const move = async (toEventId: string, more: object = {}, as: object = guest) =>
      refusal(test.api.rescheduleBooking({ ...refOf(booked), eventId: ids[0]!, toEventId, ...more }, as))
    expect(await move(ids[1]!)).toBe("FULL")
    expect(await move(ids[2]!)).toBe("CLOSED")
    expect(await move(ids[3]!, { startTime: at("2027-02-01T19:00") })).toBe("CONFLICT")
    const { event } = await test.api.createEvent({ ...mondays, recurrence: undefined }, maya)
    expect(await move(event.id)).toBe("CONFLICT")
    expect(await move("nope")).toBe("UNAUTHENTICATED")
    expect(
      await refusal(
        test.api.rescheduleBooking({ ...refOf(booked), eventId: ids[0]!, startTime: at("2027-02-01T18:00") }, guest)
      )
    ).toBe("INVALID_INPUT")
    // A host isn't held to when sign-up closed, and can go past the seats.
    const over = { bookingId: booked.booking.id, eventId: ids[0]!, toEventId: ids[1]!, allowConflicts: true }
    expect((await test.api.rescheduleBooking(over, maya)).events).toMatchObject([{ id: ids[1], coming: 2 }])
  })

  it("asks again when the series needs a yes", async () => {
    const { test, maya, ids } = await open({ requiresConfirmation: true })
    const theo = test.as("theo")
    const { booking } = await test.api.book({ eventId: ids[0]! }, theo)
    const yes = { bookingId: booking.id, requestId: booking.requestId!, status: "confirmed" as const }
    await test.api.answerRequest(yes, maya)
    await test.forget()
    const moved = await test.api.rescheduleBooking(
      { bookingId: booking.id, eventId: ids[0]!, toEventId: ids[1]! },
      theo
    )
    expect(moved.booking).toMatchObject({ status: "pending" })
    expect((await test.sent()).map(({ type }) => type).sort()).toEqual([
      "booking.requested",
      "booking.rescheduled",
      "booking.updated"
    ])
    await checkEverything(test)
  })
})

describe("giving up the rest of a series", () => {
  it("cancels one date and the later ones, in one message", async () => {
    const { test, ids, join } = await open()
    const booked = await join("Bo")
    await test.forget()
    const left = await test.api.cancelBooking({ ...refOf(booked), fromEventId: ids[2]!, reason: "Moved away" }, guest)
    expect(left.booking.status).toBe("confirmed")
    expect(left.events.map(({ status }) => status)).toEqual([
      "confirmed",
      "confirmed",
      "cancelled",
      "cancelled",
      "cancelled",
      "cancelled"
    ])
    const sent = await test.sent()
    expect(sent).toMatchObject([{ type: "booking.cancelled", data: { reason: "Moved away" } }])
    expect((sent[0]!.data as { events: { id: string }[] }).events.map(({ id }) => id)).toEqual(ids.slice(2))
    expect(await refusal(test.api.cancelBooking({ ...refOf(booked), fromEventId: "nope" }, guest))).toBe("NOT_FOUND")
    await checkEverything(test)
  })

  it("keeps the dates it's too late for", async () => {
    const { test, ids, join } = await open({ minimumCancellationNotice: 8 * 24 * 60 })
    const booked = await join("Bo")
    const left = await test.api.cancelBooking(refOf(booked), guest)
    expect(left.events.filter(({ status }) => status === "confirmed").map(({ id }) => id)).toEqual([ids[0]])
    expect(left.booking.status).toBe("confirmed")
    await checkEverything(test)
  })
})

describe("the list of bookings", () => {
  it("has a booking with several dates once, with the next ones first", async () => {
    const { test, seriesId, ids } = await open({ recurrence: "FREQ=WEEKLY;COUNT=14" })
    const theo = test.as("theo")
    const { booking } = await test.api.book({ seriesId }, theo)
    const single = await test.api.createEvent(
      { ...mondays, recurrence: undefined, startTime: at("2027-02-09T18:00") },
      test.as("maya")
    )
    const other = await test.api.book({ eventId: single.event.id }, theo)
    vi.setSystemTime(at("2027-01-19T08:00"))
    const { bookings } = await test.api.listBookings({ mine: true }, theo)
    expect(bookings.map(({ booking: { id } }) => id)).toEqual([booking.id, other.booking.id])
    expect(datesOf(bookings[0]!)).toEqual(ids.slice(2, 12))
    const last = await test.api.listBookings(
      { mine: true, from: at("2027-01-01T00:00"), to: new Date(), direction: "desc" },
      theo
    )
    expect(last.bookings.map(({ booking: { id } }) => id)).toEqual([booking.id])
    expect(datesOf(last.bookings[0]!).slice(0, 2)).toEqual([ids[1], ids[0]])
    // A page never has one that an earlier page had.
    const first = await test.api.listBookings({ mine: true, limit: 1 }, theo)
    const next = await test.api.listBookings({ mine: true, limit: 1, cursor: first.cursor! }, theo)
    expect([first, next].map((page) => page.bookings.map(({ booking: { id } }) => id))).toEqual([
      [booking.id],
      [other.booking.id]
    ])
    expect(next.cursor).toBeNull()
  })

  it("says the same status as the booking itself, whichever dates it has", async () => {
    const { test, seriesId } = await open({ recurrence: "FREQ=WEEKLY;COUNT=14", requiresConfirmation: true })
    const theo = test.as("theo")
    const { booking, events } = await test.api.book({ seriesId }, theo)
    const same = async () => {
      const [listed] = (await test.api.listBookings({ mine: true }, theo)).bookings
      const { booking: alone } = await test.api.getBooking({ bookingId: booking.id }, theo)
      expect(listed!.booking).toEqual(alone)
      return alone.status
    }
    expect(await same()).toBe("pending")
    await test.api.answerRequest(
      { bookingId: booking.id, requestId: booking.requestId!, status: "confirmed" },
      test.as("maya")
    )
    for (const { id: eventId } of events.slice(0, 11)) {
      await test.api.cancelBookingEvent({ bookingId: booking.id, eventId }, theo)
    }
    expect(await same()).toBe("confirmed")
  })

  it("is within what Cloudflare D1 allows with many series and dates", async () => {
    const test = await setupTeam()
    for (let index = 0; index < 8; index += 1) {
      const { seriesId } = await test.api.createEvent(
        { ...mondays, title: `Class ${index}`, recurrence: "FREQ=DAILY;COUNT=60" },
        test.as("maya")
      )
      await test.api.book({ seriesId: seriesId!, ...visitor }, guest)
      await test.api.book({ seriesId: seriesId! }, test.as("theo"))
    }
    const counted = limitQueries(test.database, 50)
    for (const as of ["maya", "theo"]) {
      const { result, queries } = await counted(async () => test.api.listBookings({}, test.as(as)))
      expect(result.bookings).toHaveLength(as === "maya" ? 16 : 8)
      expect(result.bookings.every(({ events }) => events.length === 10)).toBe(true)
      expect(queries).toBeLessThanOrEqual(20)
    }
  })
})
