// A series of a whole year with many people in it, on what Cloudflare D1's free plan allows per request.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, guest, limitQueries, setup, stopTheClock } from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { countsQueries } from "../test/databases.js"

stopTheClock()

type Told = { bookingId: string; eventIds: string[] }

const count = 45

/** A series every week of a year, with 45 people in all of its dates. Two of them fit in a part. */
async function open() {
  const test = setup({ limits: { rowsPerChange: 104 } })
  const maya = test.as("maya")
  const { seriesId } = await test.api.createEvent(
    {
      title: "Epee",
      startTime: at("2027-01-05T18:00"),
      durationMinutes: 60,
      timeZone: "UTC",
      recurrence: "FREQ=WEEKLY;COUNT=52",
      isPublic: true,
      capacity: 100
    },
    maya
  )
  const ref = { seriesId: seriesId! }
  const booked: { bookingId: string; key: string }[] = []
  for (let person = 0; person < count; person += 1) {
    const { booking, key } = await test.api.book({ ...ref, name: `P${person}`, email: `p${person}@client.test` }, guest)
    booked.push({ bookingId: booking.id, key: key! })
  }
  // A change reaches them in this order.
  booked.sort((a, b) => (a.bookingId < b.bookingId ? -1 : 1))
  await test.forget()
  const counted = limitQueries(test.database, 50)
  const calls: Promise<unknown>[] = []
  const actor = { ...maya, waitUntil: (promise: Promise<unknown>) => void calls.push(promise) }
  /** Changes the series, and leaves what doesn't fit in the request to a timer that fires each minute. */
  const change = async (call: () => Promise<unknown>, type: string, meanwhile: () => Promise<unknown>) => {
    await counted(async () => {
      await call()
      await Promise.all(calls)
    })
    const told = async () =>
      (await counted(async () => test.sent(type))).result.flatMap(({ data }) => (data as { people: Told[] }).people)
    const first = (await told()).length
    await meanwhile()
    let reached = first
    // Once everyone was told, it goes on for a while, so someone who's told twice is found.
    for (let run = 0, more = 0; run < 100 && more < 10; run += 1) {
      vi.setSystemTime(Date.now() + 60_000)
      // Asking what was sent delivers what is due first.
      const now = (await told()).length
      more = now === reached ? more + 1 : 0
      reached = now
    }
    return { first, people: await told() }
  }
  return { test, ref, booked, actor, change }
}

describe("a series of a whole year", () => {
  it("moves, a part at a time, while people sign up and leave", async () => {
    const { test, ref, booked, actor, change } = await open()
    const leaving = booked.slice(-2)
    const { first, people } = await change(
      async () => test.api.updateSeries({ ...ref, startTime: at("2027-01-05T17:00") }, actor),
      "series.rescheduled",
      async () => {
        vi.setSystemTime(Date.now() + 1000)
        await test.api.book({ ...ref, name: "Late", email: "late@client.test" }, guest)
        for (const { bookingId, key } of leaving) {
          await test.api.cancelBooking({ bookingId, key }, guest)
        }
      }
    )
    // A database that doesn't count queries has it all done at once.
    expect(first).toBeLessThan(countsQueries ? 10 : count + 1)
    // Then those who left had heard it before they did.
    const told = countsQueries ? booked.slice(0, -2) : booked
    expect(people.map(({ bookingId }) => bookingId).sort()).toEqual(told.map(({ bookingId }) => bookingId))
    expect(new Set(people.map(({ eventIds }) => eventIds.length))).toEqual(new Set([52]))
    await checkEverything(test)
  })

  it("is cancelled a part at a time, and frees everyone in it", async () => {
    const { test, ref, booked, actor, change } = await open()
    const { first, people } = await change(
      async () => test.api.cancelSeries({ ...ref, reason: "Closed" }, actor),
      "series.cancelled",
      async () => undefined
    )
    // A database that doesn't count queries has it all done at once.
    expect(first).toBeLessThan(countsQueries ? 10 : count + 1)
    expect(people.map(({ bookingId }) => bookingId).sort()).toEqual(booked.map(({ bookingId }) => bookingId))
    expect(new Set(people.map(({ eventIds }) => eventIds.length))).toEqual(new Set([52]))
    await checkEverything(test)
  })
})
