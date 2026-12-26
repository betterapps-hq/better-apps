// A host's yes that comes at the last moment, while someone else already counts on that host's time being free again.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  adminSeesAll,
  at,
  colleagues,
  giveHours,
  guest,
  hostedBy,
  openTeam,
  setup,
  stopTheClock,
  visitor,
  type TestApp
} from "../test/app.js"
import { checkEverything, tables } from "../test/check.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const two = at("2027-01-05T14:00")
const [inTime, late] = [at("2027-01-04T08:59"), at("2027-01-04T09:01")]
const kim = { person: { name: "Kim", email: "kim@client.test" } }
const lesson = { title: "Lesson", durationMinutes: 60 }
const weekly = "FREQ=WEEKLY;COUNT=3"

const codeOf = async (call: Promise<unknown>) =>
  call.then(
    () => "ok",
    (error: unknown) => (error as { code?: string }).code ?? String(error)
  )

type Meanwhile = { moment: number; run: () => Promise<unknown> }

/** Ben was asked for a lesson at ten, and has until nine to say yes. */
async function openClub() {
  let next: Meanwhile | null = null
  let reads = 0
  const onQuery = async () => {
    reads += 1
    if (next?.moment === reads) {
      const { run } = next
      next = null
      await run()
    }
  }
  const test = setup(adminSeesAll, { people: colleagues, onQuery }) as TestApp
  const { api } = test
  const ada = test.as("ada")
  await giveHours(test, ["ann", "ben", "cat"])
  const asks = await openTeam(test, hostedBy("ben"), { requiresConfirmation: true, confirmWithin: 60 })
  const { booking, events } = await api.book({ eventTypeId: asks, startTime: ten, ...visitor }, guest)
  const { requestId } = (await api.getBooking({ bookingId: booking.id }, ada)).booking
  return {
    test,
    api,
    ada,
    askedId: events[0]!.id,
    /** The status of the lesson that Ben was asked for. */
    statusOf: async () => (await api.getBooking({ bookingId: booking.id }, ada)).booking.status,
    /** What whoever asked for it heard since. */
    heard: async () =>
      (await test.sent())
        .filter(({ data }) => (data as { booking?: { id: string } }).booking?.id === booking.id)
        .map(({ type }) => type)
        .filter((type) => type !== "booking.requested"),
    /** Ben's yes, from someone who pressed the button before nine. */
    sayYes: async () => {
      vi.setSystemTime(inTime)
      return codeOf(
        api.answerRequest({ bookingId: booking.id, requestId: requestId!, status: "confirmed" }, ada)
      ).finally(() => vi.setSystemTime(late))
    },
    /** Does something, and something else right before one of its reads or its write. Returns whether it came to that. */
    during: async (moment: number, run: () => Promise<unknown>, call: () => Promise<unknown>) => {
      reads = 0
      next = { moment, run }
      await call()
      const isMade = next === null
      next = null
      return isMade
    }
  }
}

type Club = Awaited<ReturnType<typeof openClub>>
type Told = { overlaps: { forEventId: string }[] }

/** Each way that Ben gets something else at ten. */
const ways: Record<string, (club: Club) => Promise<() => Promise<Told>>> = {
  "is booked": async ({ test, api }) => {
    const eventTypeId = await openTeam(test, hostedBy("ben"))
    return async () => api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
  },
  "is booked for several dates": async ({ test, api, ada }) => {
    const eventTypeId = await openTeam(test, hostedBy("ben"), { recurrence: "FREQ=WEEKLY", maxOccurrences: 3 })
    return async () => api.book({ eventTypeId, startTime: ten, recurrenceCount: 3, ...kim }, ada)
  },
  "is booked over what's there": async ({ test, api, ada }) => {
    const eventTypeId = await openTeam(test, hostedBy("ben"))
    return async () => api.book({ eventTypeId, startTime: ten, allowConflicts: true, ...kim }, ada)
  },
  "has a booking moved there": async ({ test, api, ada }) => {
    const eventTypeId = await openTeam(test, hostedBy("ben"))
    const { booking, events } = await api.book({ eventTypeId, startTime: two, ...kim }, ada)
    return async () => api.rescheduleBooking({ bookingId: booking.id, eventId: events[0]!.id, startTime: ten }, ada)
  },
  "comes along to a lesson": async ({ test, api, ada }) => {
    const eventTypeId = await openTeam(test, hostedBy("cat"), { capacity: 4 })
    return async () => api.book({ eventTypeId, startTime: ten, attendeeIds: ["ben"], ...kim }, ada)
  },
  "gets a new event": async ({ api, ada }) => {
    return async () => api.createEvent({ ...lesson, startTime: ten, hosts: hostedBy("ben") }, ada)
  },
  "gets a new series": async ({ api, ada }) => {
    return async () => api.createEvent({ ...lesson, startTime: ten, hosts: hostedBy("ben"), recurrence: weekly }, ada)
  },
  "is put on an event": async ({ api, ada }) => {
    const { event } = await api.createEvent({ ...lesson, startTime: ten, hosts: hostedBy("cat") }, ada)
    return async () => api.updateEvent({ eventId: event.id, hosts: hostedBy("ben") }, ada)
  },
  "has an event moved there": async ({ api, ada }) => {
    const { event } = await api.createEvent({ ...lesson, startTime: two, hosts: hostedBy("ben") }, ada)
    return async () => api.updateEvent({ eventId: event.id, startTime: ten }, ada)
  },
  "gets a cancelled event back": async ({ test, api, ada }) => {
    const { event } = await api.createEvent({ ...lesson, startTime: two, hosts: hostedBy("ben") }, ada)
    await api.cancelEvent({ eventId: event.id }, ada)
    await test.forget()
    return async () => api.updateEvent({ eventId: event.id, status: "scheduled", startTime: ten }, ada)
  },
  "is put on a series": async ({ api, ada }) => {
    const series = { ...lesson, startTime: ten, hosts: hostedBy("cat"), recurrence: weekly }
    const { seriesId } = await api.createEvent(series, ada)
    return async () => api.updateSeries({ seriesId: seriesId!, hosts: hostedBy("ben") }, ada)
  },
  "has a series moved there": async ({ api, ada }) => {
    const series = { ...lesson, startTime: two, hosts: hostedBy("ben"), recurrence: weekly }
    const { seriesId } = await api.createEvent(series, ada)
    return async () => api.updateSeries({ seriesId: seriesId!, startTime: ten }, ada)
  }
}

/** The events at ten that Ben hosts or comes to, whatever the calls answered. */
async function atTen({ test }: Club): Promise<string[]> {
  const { places } = await tables(test)
  return places
    .filter((row) => row.userId === "ben" && row.busyFrom !== null && row.startTime === ten.getTime())
    .map(({ eventId }) => eventId)
}

/** How many moments to go on at a time while someone gets something else. With `STEP=1` it's every single one. */
const longStep = Number(process.env["STEP"] ?? 4)

/**
 * Lets someone do one of these while the yes is on its way, or says yes while they're at it. It's tried at moments from
 * the first read to after the last write. Returns how the yes went in some of them.
 */
async function atManyMoments(way: string, isDuringYes: boolean): Promise<Set<string | undefined>> {
  const answers = new Set<string | undefined>()
  // A yes is short, so it's tried at all of its moments.
  const step = isDuringYes ? 1 : longStep
  // Each way starts at another moment, so together they have them all.
  for (let moment = 1 + (Object.keys(ways).indexOf(way) % step); ; moment += step) {
    vi.setSystemTime(at("2027-01-04T08:00"))
    const club = await openClub()
    const { test, askedId, sayYes, statusOf, heard, during } = club
    const put = await ways[way]!(club)
    let answer: string | undefined
    let code: string | undefined
    let overlaps: Told["overlaps"] = []
    const yes = async () => {
      answer = await sayYes()
    }
    const other = async () => {
      vi.setSystemTime(late)
      code = await codeOf(
        put().then((told) => {
          overlaps = told.overlaps
        })
      )
      vi.setSystemTime(isDuringYes ? inTime : late)
    }
    if (!(await (isDuringYes ? during(moment, other, yes) : during(moment, yes, other)))) {
      break
    }
    const events = await atTen(club)
    const isKept = events.includes(askedId)
    expect([answer, await statusOf()]).toEqual(isKept ? ["ok", "confirmed"] : ["CLOSED", "declined"])
    // Ben can only have both when whoever put them there was told.
    expect(events).toHaveLength(isKept && code === "ok" ? 2 : 1)
    expect(overlaps.length > 0).toBe(events.length === 2)
    await test.goTo(at("2027-01-04T09:02"))
    expect(await heard()).toEqual([isKept ? "booking.confirmed" : "booking.declined"])
    expect(test.errors).toEqual([])
    const over = new Set(overlaps.map(({ forEventId }) => forEventId))
    await checkEverything(test, { all: over, over })
    answers.add(answer)
  }
  return answers
}

/** Each of the two was first in some of them. */
const either = new Set(["ok", "CLOSED"])

describe("a host who gets something else while their yes is on its way", () => {
  it.each(Object.keys(ways))("%s, and is in one place, or whoever did that is told", async (way) => {
    expect(await atManyMoments(way, false)).toEqual(either)
  })

  it.each(["is booked", "is put on an event", "has a series moved there"])("%s before it's saved", async (way) => {
    expect(await atManyMoments(way, true)).toEqual(either)
  })
})
