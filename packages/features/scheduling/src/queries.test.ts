import { isSqlite } from "@better-apps/testing/database"
// How much each common call asks of the database, up to its answer. A batch is one query. A trip is when it waits for the database or for the
// app's identity provider. Whatever it asks at the same time is one trip, so with a database that's further away, the
// trips are what someone waits for.
import { expect, it, vi } from "vite-plus/test"
import {
  adminSeesAll,
  at,
  colleagues,
  giveHours,
  guest,
  hostedBy,
  limitQueries,
  openTeam,
  setup,
  setupMeanwhile,
  stopTheClock,
  visitor,
  weekdays,
  type TestApp
} from "../test/app.js"

stopTheClock()

const tuesday = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }

/** Counts trips. It holds back whatever is asked until nothing else is, and then lets it all through at once. */
function countTrips() {
  let trips = 0
  let held: Promise<void> | null = null
  const nothingElse = async () => {
    for (let turn = 0; turn < 5; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve))
    }
    // What starts right before the answer, such as sending the messages, isn't counted.
    trips += 1
    held = null
  }
  return {
    wait: async () => {
      held ??= nothingElse()
      await held
    },
    /** How many there were since the last time. */
    lap: () => {
      const count = trips
      trips = 0
      return count
    }
  }
}

/** An app that says how many queries and trips a call takes before it answers. */
function setupCounted() {
  const { wait, lap } = countTrips()
  const test = setup(adminSeesAll, { people: colleagues, onQuery: wait }) as TestApp
  for (const name of ["getUsers", "getActorsFor"] as const) {
    const ask = test.identity[name]!.bind(test.identity) as (...args: unknown[]) => Promise<unknown>
    vi.spyOn(test.identity, name).mockImplementation((async (...args: unknown[]) => {
      await wait()
      return ask(...args)
    }) as never)
  }
  const counted = limitQueries(test.database)
  const taken: Record<string, string> = {}
  return {
    test,
    taken,
    measure: async <Result>(
      name: string,
      as: { actor?: unknown; request?: Request },
      call: (context: typeof guest & { waitUntil: (sending: Promise<unknown>) => void }) => Promise<Result>
    ) => {
      const sending: Promise<unknown>[] = []
      lap()
      // The messages go out after the answer.
      const context = { ...as, waitUntil: (one: Promise<unknown>) => void sending.push(one) } as never
      let trips = 0
      const { result, queries } = await counted(async () => {
        const answer = await call(context)
        trips = lap()
        return answer
      })
      taken[name] = `${queries} queries in ${trips} trips`
      await Promise.all(sending)
      return result
    }
  }
}

// When one of these goes up, look at what was added. It's often something the call read already, or that it can read along
// with something else.
it.skipIf(!isSqlite)("takes as few queries and trips as it can", async () => {
  const { test, taken, measure } = setupCounted()
  const [ada, sam] = [test.as("ada"), test.as("sam")]
  await giveHours(test, ["ann", "ben", "cat"])
  const lesson = await openTeam(test, hostedBy("ben"))
  const either = await openTeam(test, hostedBy("ann", "ben", "cat"), { availabilityMethod: "maxAvailability" })
  const all = await openTeam(test, hostedBy("ann", "ben", "cat"), { requiresConfirmation: true, confirmWithin: 60 })

  await measure("open times", guest, async (context) =>
    test.api.getAvailability({ eventTypeId: lesson, ...tuesday }, context)
  )
  await measure("open times of three hosts", guest, async (context) =>
    test.api.getAvailability({ eventTypeId: either, ...tuesday }, context)
  )
  const { booking: first, key } = await measure("a guest books", guest, async (context) =>
    test.api.book({ eventTypeId: lesson, startTime: at("2027-01-05T10:00"), ...visitor }, context)
  )
  const { booking, events } = await measure("someone signed in books", sam, async (context) =>
    test.api.book({ eventTypeId: lesson, startTime: at("2027-01-05T11:00") }, context)
  )
  await measure("one of three hosts is booked", guest, async (context) =>
    test.api.book({ eventTypeId: either, startTime: at("2027-01-06T12:00"), ...visitor }, context)
  )
  const { booking: asked } = await measure("three hosts are asked", guest, async (context) =>
    test.api.book({ eventTypeId: all, startTime: at("2027-01-05T12:00"), ...visitor }, context)
  )
  const requestId = (await test.api.getBooking({ bookingId: asked.id }, ada)).booking.requestId!
  await measure("they say yes", ada, async (context) =>
    test.api.answerRequest({ bookingId: asked.id, requestId, status: "confirmed" }, context)
  )
  await measure("someone opens their booking", sam, async (context) =>
    test.api.getBooking({ bookingId: booking.id }, context)
  )
  await measure("they move it", sam, async (context) =>
    test.api.rescheduleBooking(
      { bookingId: booking.id, eventId: events[0]!.id, startTime: at("2027-01-05T09:00") },
      context
    )
  )
  await measure("they cancel it", sam, async (context) => test.api.cancelBooking({ bookingId: booking.id }, context))
  await measure("a guest cancels", guest, async (context) =>
    test.api.cancelBooking({ bookingId: first.id, key: key! }, context)
  )
  const open = { title: "Open fencing", isPublic: true, capacity: 10, durationMinutes: 60, hosts: hostedBy("ben") }
  const { event } = await measure("a host makes an event", ada, async (context) =>
    test.api.createEvent({ ...open, startTime: at("2027-01-05T14:00") }, context)
  )
  await measure("someone signed in joins it", sam, async (context) => test.api.book({ eventId: event.id }, context))
  await measure("a guest joins it", guest, async (context) => test.api.book({ eventId: event.id, ...visitor }, context))
  await measure("someone opens it", sam, async (context) => test.api.getEvent({ eventId: event.id }, context))
  await measure("it moves", ada, async (context) =>
    test.api.updateEvent({ eventId: event.id, startTime: at("2027-01-05T15:00") }, context)
  )
  await measure("it's cancelled", ada, async (context) => test.api.cancelEvent({ eventId: event.id }, context))
  const { seriesId } = await measure("a host makes a series", ada, async (context) =>
    test.api.createEvent(
      { ...open, startTime: at("2027-01-07T14:00"), recurrence: "FREQ=WEEKLY;COUNT=8", bookedAsWhole: true },
      context
    )
  )
  await measure("someone joins the series", sam, async (context) => test.api.book({ seriesId: seriesId! }, context))
  await measure("the series moves", ada, async (context) =>
    test.api.updateSeries({ seriesId: seriesId!, startTime: at("2027-01-07T15:00") }, context)
  )
  await measure("a list of events", ada, async (context) => test.api.listEvents({}, context))
  await measure("a list of bookings", sam, async (context) => test.api.listBookings({}, context))

  expect(test.errors).toEqual([])
  expect(taken).toEqual({
    "open times": "5 queries in 3 trips",
    "open times of three hosts": "5 queries in 3 trips",
    "a guest books": "8 queries in 5 trips",
    "someone signed in books": "9 queries in 5 trips",
    "one of three hosts is booked": "10 queries in 5 trips",
    "three hosts are asked": "10 queries in 5 trips",
    "they say yes": "9 queries in 4 trips",
    "someone opens their booking": "8 queries in 4 trips",
    "they move it": "15 queries in 7 trips",
    "they cancel it": "13 queries in 9 trips",
    "a guest cancels": "12 queries in 8 trips",
    "a host makes an event": "4 queries in 4 trips",
    "someone signed in joins it": "10 queries in 6 trips",
    "a guest joins it": "7 queries in 4 trips",
    "someone opens it": "8 queries in 5 trips",
    "it moves": "13 queries in 6 trips",
    "it's cancelled": "11 queries in 5 trips",
    "a host makes a series": "4 queries in 4 trips",
    "someone joins the series": "15 queries in 7 trips",
    "the series moves": "23 queries in 13 trips",
    "a list of events": "13 queries in 5 trips",
    "a list of bookings": "15 queries in 8 trips"
  })
})

it("looks everything up again when someone else was first", async () => {
  const { test, before } = setupMeanwhile()
  await giveHours(test, ["maya"])
  const eventTypeId = await openTeam(test, hostedBy("maya"))
  const { schedules } = await test.api.listSchedules({ userId: "maya" })
  const book = async (startTime: Date) => test.api.book({ eventTypeId, startTime, ...visitor }, guest)
  // She stops working in the morning, and gets a booking in the afternoon.
  before("batch", async () => {
    await test.api.updateSchedule({
      scheduleId: schedules[0]!.id,
      hours: { ...weekdays, TU: [["13:00", "17:00"]] }
    })
    await book(at("2027-01-05T14:00"))
  })
  await expect(book(at("2027-01-05T10:00"))).rejects.toMatchObject({ code: "TAKEN" })
})
