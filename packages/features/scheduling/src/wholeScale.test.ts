// A series of a whole year that's booked as a whole, with many people in it, on what Cloudflare D1's free plan allows
// per request.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, guest, limitQueries, setup, stopTheClock } from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

type Told = { bookingId: string; eventIds: string[] }

const typed = (name: string) => ({ name, email: `${name}@client.test` })

/** A course each week, with some people in it who a host has to let in. */
async function open({ dates, people }: { dates: number; people: number }) {
  const test = setup({ limits: { rowsPerChange: 104 } })
  const maya = test.as("maya")
  const { seriesId } = await test.api.createEvent(
    {
      title: "Epee, level 1",
      startTime: at("2027-01-05T18:00"),
      durationMinutes: 60,
      timeZone: "UTC",
      recurrence: `FREQ=WEEKLY;COUNT=${dates}`,
      bookedAsWhole: true,
      isPublic: true,
      capacity: 100
    },
    maya
  )
  const ref = { seriesId: seriesId! }
  for (let person = 0; person < people; person += 1) {
    await test.api.addSeriesAttendees({ ...ref, people: [typed(`p${person}`)] }, maya)
  }
  await test.forget()
  const counted = limitQueries(test.database, 50)
  /** What a call does and sends within its own request. What doesn't fit of a big change goes on in a later one. */
  const request = async <Result>(call: (as: object) => Promise<Result>, { goesOn = false } = {}) => {
    test.errors.length = 0
    const calls: Promise<unknown>[] = []
    const actor = { ...maya, waitUntil: (promise: Promise<unknown>) => void calls.push(promise) }
    const { result } = await counted(async () => {
      const answer = await call(actor)
      await Promise.all(calls)
      return answer
    })
    expect(goesOn ? [] : test.errors).toEqual([])
    return result
  }
  /**
   * Lets a timer that fires each minute do the rest, and returns everyone who was told. A message whose run was cut off
   * can come again with the same id, so each of those counts once.
   */
  const settle = async (type: string) => {
    const told = async () => {
      const { result } = await counted(async () => test.sent(type))
      const messages = new Map(result.map(({ id, data }) => [id, data as { people: Told[] }]))
      return [...messages.values()].flatMap(({ people }) => people)
    }
    let reached = (await told()).length
    for (let run = 0, more = 0; run < 100 && more < 10; run += 1) {
      vi.setSystemTime(Date.now() + 60_000)
      const now = (await told()).length
      more = now === reached ? more + 1 : 0
      reached = now
    }
    return told()
  }
  return { test, maya, ref, request, settle }
}

describe("a series of a whole year that's booked as a whole", () => {
  it("fits everything that people and hosts do in one request each", async () => {
    const { test, maya, ref, request, settle } = await open({ dates: 52, people: 40 })
    const { api } = test
    const { booking, key } = await request(async () => api.book({ ...ref, ...typed("Bo") }, guest))
    const mine = { bookingId: booking.id, key: key! }
    const { events } = await request(async () => api.getBooking(mine, guest))
    expect(events).toHaveLength(52)
    const [first, second, third] = events.map(({ id }) => id)
    await request(async () => api.answerBookingEvent({ ...mine, eventId: second!, answer: "no" }, guest))

    // One who asks, one who's invited, and people that a host adds.
    await request(async (as) => api.updateSeries({ ...ref, requiresConfirmation: true }, as), { goesOn: true })
    await settle("series.updated")
    const asked = await request(async () => api.book({ ...ref, ...typed("Kim") }, guest))
    const yes = { bookingId: asked.booking.id, requestId: asked.booking.requestId!, status: "confirmed" as const }
    await request(async (as) => api.answerRequest(yes, as))
    const invited = await request(async (as) => api.inviteToSeries({ ...ref, people: [{ userId: "theo" }] }, as))
    const theirs = { bookingId: invited.bookings[0]!.id, answer: "yes" as const }
    await request(async () => api.answerInvitation(theirs, test.as("theo")))
    await request(async (as) => api.addSeriesAttendees({ ...ref, people: [typed("Ada"), typed("Lin")] }, as))

    // What a host does to one date reaches everyone in it.
    await request(async (as) => api.updateEvent({ eventId: first!, startTime: at("2027-01-05T19:00") }, as))
    await request(async (as) => api.cancelEvent({ eventId: third! }, as))
    await request(async (as) => api.updateEvent({ eventId: third!, status: "scheduled" }, as))

    const { counts } = await request(async () => api.listSeriesAttendees({ ...ref, limit: 100 }, maya))
    expect(counts?.status.confirmed).toBe(45)
    await request(async () => api.listAttendees({ eventId: first!, limit: 100 }, maya))
    await request(async () => api.listBookings({ ...ref, limit: 50 }, maya))
    await request(async () => api.listEvents({ ...ref, limit: 100 }, maya))
    await request(async () => api.listSeries({}, maya))
    await request(async () => api.cancelBooking(mine, guest))
    await checkEverything(test)
  })

  it("gets more dates, and gives everyone their place on them a part at a time", async () => {
    const { test, ref, request, settle } = await open({ dates: 10, people: 40 })
    const big = { goesOn: true }
    await request(async (as) => test.api.updateSeries({ ...ref, recurrence: "FREQ=WEEKLY;COUNT=50" }, as), big)
    // Someone who joins meanwhile has all of them at once, and is told by their own booking.
    await request(async () => test.api.book({ ...ref, ...typed("Late") }, guest), big)
    const told = await settle("series.extended")
    expect(new Set(told.map(({ bookingId }) => bookingId)).size).toBe(40)
    expect(told).toHaveLength(40)
    expect(new Set(told.map(({ eventIds }) => eventIds.length))).toEqual(new Set([40]))
    await checkEverything(test)
  })

  it("moves and is cancelled a part at a time, and tells everyone once", async () => {
    const { test, ref, request, settle } = await open({ dates: 52, people: 40 })
    const big = { goesOn: true }
    await request(async (as) => test.api.updateSeries({ ...ref, startTime: at("2027-01-05T17:00") }, as), big)
    const moved = await settle("series.rescheduled")
    expect(new Set(moved.map(({ bookingId }) => bookingId)).size).toBe(40)
    expect(moved).toHaveLength(40)
    await checkEverything(test)
    await request(async (as) => test.api.cancelSeries({ ...ref, reason: "Closed" }, as), big)
    const cancelled = await settle("series.cancelled")
    expect(new Set(cancelled.map(({ bookingId }) => bookingId)).size).toBe(40)
    expect(cancelled).toHaveLength(40)
    await checkEverything(test)
  })
})
