// Cancelling all of a series, or its dates from one on.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  at,
  guest,
  hostedBy,
  limitQueries,
  openForBooking,
  refusal,
  setup,
  stopTheClock,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Told = { bookingId: string; name: string; status: string; previousStatus: string; eventIds: string[] }
type Cancelled = { eventIds: string[]; people: Told[]; reason: string | null }

const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

/** A series on Tuesdays at 18:00, from 5 January on, for 6 weeks. */
const tuesdays: NewEvent = {
  title: "Epee for beginners",
  startTime: at("2027-01-05T18:00"),
  durationMinutes: 90,
  timeZone: "UTC",
  recurrence: "FREQ=WEEKLY;COUNT=6",
  isPublic: true,
  capacity: 30
}

async function open(input: Partial<NewEvent> = {}, options: Parameters<typeof setup>[0] = {}) {
  const test = setup(options) as TestApp
  const maya = test.as("maya")
  const seriesId = (await test.api.createEvent({ ...tuesdays, ...input }, maya)).seriesId!
  const from = at("2027-01-01T00:00")
  const list = async (status: "scheduled" | "cancelled") =>
    (await test.api.listEvents({ seriesId, limit: 100, from, status }, maya)).events
  const ids = (await list("scheduled")).map(({ id }) => id)
  await test.forget()
  return {
    test,
    maya,
    seriesId,
    ids,
    list,
    join: async (name: string) => test.api.book({ seriesId, ...typed(name) }, guest),
    joinDate: async (index: number, name: string) => test.api.book({ eventId: ids[index]!, ...typed(name) }, guest),
    cancel: async (input: object = {}, as: object = maya) => test.api.cancelSeries({ seriesId, ...input }, as),
    told: async () => (await test.sent("series.cancelled")).map(({ data }) => data as Cancelled)
  }
}

describe("cancelling a series", () => {
  it("cancels every date that's ahead, and tells everyone once", async () => {
    const { test, ids, list, join, joinDate, cancel, told } = await open()
    const all = await join("Ann")
    await joinDate(3, "Ben")
    await test.goTo(at("2027-01-06T09:00"))
    await test.forget()
    const { series, viewer } = await cancel({ reason: "The hall is closing" })
    expect(series).toMatchObject({
      status: "scheduled",
      recurrence: "FREQ=WEEKLY;UNTIL=20270111",
      lastStartTime: at("2027-01-05T18:00")
    })
    expect(viewer.canBook).toBe(false)
    expect((await list("scheduled")).map(({ id }) => id)).toEqual([ids[0]])
    expect((await list("cancelled")).map(({ id, reason }) => ({ id, reason }))).toEqual(
      ids.slice(1).map((id) => ({ id, reason: "The hall is closing" }))
    )
    expect((await test.sent()).map(({ type }) => type)).toEqual(["series.cancelled"])
    const [message] = await told()
    expect(message).toMatchObject({
      eventIds: ids.slice(1),
      reason: "The hall is closing",
      endedBy: { type: "user", userId: "maya", name: "Maya Chen" }
    })
    expect(message?.people).toHaveLength(2)
    expect(message?.people.find(({ name }) => name === "Ann")).toMatchObject({
      bookingId: all.booking.id,
      previousStatus: "confirmed",
      status: "cancelled",
      eventIds: ids.slice(1)
    })
    expect(message?.people.find(({ name }) => name === "Ben")?.eventIds).toEqual([ids[3]])
    await checkEverything(test)
    // The one that was held is still in what Ann booked.
    const { events } = await test.api.getBooking({ bookingId: all.booking.id, key: all.key! }, guest)
    expect(events.map(({ status }) => status)).toEqual(["confirmed", ...ids.slice(1).map(() => "cancelled")])
  })

  it("is all of it when nothing has started, and does nothing the second time", async () => {
    const { test, cancel, seriesId } = await open()
    const first = await cancel()
    expect(first.series).toMatchObject({ status: "cancelled" })
    await test.forget()
    const again = await cancel({ reason: "Again" })
    expect(again.series).toEqual(first.series)
    expect(await test.sent()).toEqual([])
    expect((await test.api.listSeries({}, test.as("maya"))).series).toEqual([])
    expect((await test.api.getSeries({ seriesId }, test.as("maya"))).series.status).toBe("cancelled")
    await checkEverything(test)
  })

  it("can start with one of its dates", async () => {
    const { test, ids, list, cancel, told } = await open()
    const { series } = await cancel({ fromEventId: ids[4]! })
    expect(series).toMatchObject({ status: "scheduled", lastStartTime: at("2027-01-26T18:00") })
    expect((await list("scheduled")).map(({ id }) => id)).toEqual(ids.slice(0, 4))
    expect((await told())[0]?.eventIds).toEqual(ids.slice(4))
    await checkEverything(test)
  })

  it("adds no more dates to one without an end", async () => {
    const { test, seriesId, maya, ids, list, cancel } = await open({ recurrence: "FREQ=WEEKLY" })
    await cancel({ fromEventId: ids[3]! })
    await test.goTo(at("2027-01-20T09:00"))
    expect((await list("scheduled")).map(({ id }) => id)).toEqual(ids.slice(0, 3))
    await test.goTo(at("2028-06-01T09:00"))
    const later = await test.api.listEvents({ seriesId, from: at("2028-01-01T00:00") }, maya)
    expect(later.events).toEqual([])
    await checkEverything(test)
  })

  it("takes the dates that were moved or changed alone too", async () => {
    const { test, maya, ids, list, cancel, told } = await open()
    await test.api.updateEvent({ eventId: ids[5]!, startTime: at("2027-01-09T10:00"), location: "Outside" }, maya)
    await test.api.cancelEvent({ eventId: ids[2]!, reason: "Snow" }, maya)
    await test.forget()
    // From the one that was moved to come second.
    const { series } = await cancel({ fromEventId: ids[5]!, reason: "The end" })
    expect((await list("scheduled")).map(({ id }) => id)).toEqual([ids[0]])
    expect((await told())[0]?.eventIds).toEqual([ids[5], ids[1], ids[3], ids[4]])
    const { event } = await test.api.getEvent({ eventId: ids[2]! }, maya)
    expect(event.reason).toBe("Snow")
    expect(series.lastStartTime).toEqual(at("2027-01-05T18:00"))
    await checkEverything(test)
  })

  it("ends requests that nobody answered, and invitations", async () => {
    const { test, maya, ids, join, cancel, told } = await open({ requiresConfirmation: true })
    const { booking, key } = await join("Ann")
    await test.api.invite({ eventId: ids[1]!, people: [typed("Ivy")] }, maya)
    await test.forget()
    await cancel()
    const [message] = await told()
    expect(message?.people.map(({ name, previousStatus }) => [name, previousStatus]).sort()).toEqual([
      ["Ann", "pending"],
      ["Ivy", "invited"]
    ])
    const seen = await test.api.getBooking({ bookingId: booking.id, key: key! }, guest)
    expect(seen.booking.status).toBe("cancelled")
    // Its time to answer runs out later, which nobody hears about.
    await test.forget()
    await test.goTo(at("2027-03-01T09:00"))
    expect(await test.sent()).toEqual([])
    await checkEverything(test)
  })

  it("ends a date that waits for another time too", async () => {
    const test = setup() as TestApp
    const { id: eventTypeId } = await openForBooking(test, { recurrence: "FREQ=WEEKLY", maxOccurrences: 5 })
    const startTime = at("2027-01-05T09:00")
    const { booking, events, key } = await test.api.book(
      { eventTypeId, startTime, recurrenceCount: 3, ...typed("Ann") },
      guest
    )
    const maya = test.as("maya")
    const { event } = await test.api.getEvent({ eventId: events[0]!.id }, maya)
    await test.api.requestReschedule({ bookingId: booking.id, eventId: events[1]!.id, answer: "no" }, maya)
    await test.forget()
    await test.api.cancelSeries({ seriesId: event.seriesId!, reason: "I'm leaving" }, maya)
    const [message] = (await test.sent("series.cancelled")).map(({ data }) => data as Cancelled)
    expect(message?.people).toMatchObject([{ name: "Ann", eventIds: events.map(({ id }) => id) }])
    const ref = { bookingId: booking.id, key: key! }
    expect((await test.api.getBooking(ref, guest)).booking.status).toBe("cancelled")
    // She can't pick another time for it any more.
    const move = { ...ref, eventId: events[1]!.id, startTime: at("2027-01-13T09:00") }
    expect(await refusal(test.api.rescheduleBooking(move, guest))).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("is for its hosts and managers, and asks the app's hook", async () => {
    const asked = vi.fn<(title: string) => void>()
    const { test, ids, cancel } = await open(
      {},
      {
        hooks: {
          before: {
            cancelSeries: ({ input, series }) => {
              asked(series.title)
              return input
            }
          }
        }
      }
    )
    expect(await refusal(cancel({}, test.as("theo")))).toBe("FORBIDDEN")
    expect(await refusal(cancel({}, guest))).toBe("UNAUTHENTICATED")
    expect(asked).not.toHaveBeenCalled()
    await test.goTo(at("2027-01-06T09:00"))
    expect(await refusal(cancel({ fromEventId: ids[0]! }))).toBe("CLOSED")
    expect(await refusal(cancel({ fromEventId: "nope" }))).toBe("NOT_FOUND")
    await cancel({}, test.as("ada"))
    expect(asked).toHaveBeenLastCalledWith("Epee for beginners")
    await test.goTo(at("2027-03-01T09:00"))
    expect(await refusal(cancel())).toBe("CLOSED")
  })

  it("is over once its last date has started", async () => {
    const { test, cancel } = await open()
    await test.goTo(at("2027-02-09T18:00"))
    expect(await refusal(cancel())).toBe("CLOSED")
  })

  it("frees its hosts, also the stand-ins", async () => {
    const { test, ids, cancel } = await open()
    await test.api.updateEvent({ eventId: ids[1]!, hosts: hostedBy("theo") }, test.as("ada"))
    await cancel()
    const { overlaps } = await test.api.createEvent(
      { title: "Lesson", startTime: at("2027-01-12T18:00"), durationMinutes: 60, timeZone: "UTC" },
      test.as("theo")
    )
    expect(overlaps).toEqual([])
    await checkEverything(test)
  })
})

describe("cancelling a series with very many people", () => {
  const names = Array.from({ length: 9 }, (_, index) => `Guest${index}`)

  it("tells them a part at a time, and nobody twice", async () => {
    const { test, join, joinDate, cancel, told } = await open({}, { limits: { rowsPerChange: 12 } })
    const booked: string[] = []
    for (const name of names) {
      booked.push((await join(name)).booking.id)
    }
    booked.push((await joinDate(2, "Ben")).booking.id)
    await test.forget()
    await cancel()
    const parts = await told()
    expect(parts.length).toBeGreaterThan(3)
    expect(parts.every(({ eventIds }) => eventIds.length === 6)).toBe(true)
    const people = parts.flatMap((part) => part.people)
    expect(people.map(({ bookingId }) => bookingId).sort()).toEqual(booked.sort())
    await checkEverything(test)
  })

  it("keeps to what Cloudflare D1 allows per request", async () => {
    const { test, seriesId, join } = await open({ recurrence: "FREQ=DAILY;COUNT=200" })
    await test.api.updateSeries({ seriesId, hosts: hostedBy("maya", "theo") }, test.as("ada"))
    for (const name of names.slice(0, 3)) {
      await join(name)
    }
    await test.forget()
    const counted = limitQueries(test.database, 50)
    let delivery: Promise<unknown> = Promise.resolve()
    const waitUntil = (promise: Promise<unknown>) => void (delivery = promise)
    const { result, queries } = await counted(async () =>
      test.api.cancelSeries({ seriesId }, { ...test.as("ada"), waitUntil })
    )
    await delivery
    expect(queries).toBeLessThanOrEqual(50)
    expect(result.series.status).toBe("cancelled")
    await checkEverything(test)
  })
})
