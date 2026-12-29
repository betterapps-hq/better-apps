// Booking an appointment several times over.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  at,
  guest,
  hostedBy,
  limitQueries,
  openForBooking,
  openTeam,
  refusal,
  setup,
  setupTeam,
  stopTheClock,
  visitor,
  weekdays,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { schedulingSubjectTypes } from "./index.js"

stopTheClock()

type Settings = Parameters<typeof openForBooking>[1]
type Booked = Awaited<ReturnType<TestApp["api"]["book"]>>

const weekly = { title: "Therapy", durationMinutes: 60, recurrence: "FREQ=WEEKLY", maxOccurrences: 12 } as const
const nine = at("2027-01-11T09:00")

const startsOf = ({ events }: Pick<Booked, "events">) =>
  events.map(({ startTime }) => new Date(startTime).toISOString().slice(0, 16))
const hostsOf = ({ events }: Pick<Booked, "events">) => events.map(({ hosts }) => hosts.map(({ userId }) => userId))

/** The dates that a refusal names. */
const issuesOf = async (call: Promise<unknown>) =>
  call.then(
    () => [],
    (error: { issues?: { path?: unknown }[] }) => error.issues?.map(({ path }) => String(path).slice(0, 16))
  )

async function open(settings: Settings = {}, options: Parameters<typeof setup>[0] = {}) {
  const test = setup(options) as TestApp
  const eventType = await openForBooking(test, { ...weekly, ...settings })
  await test.forget()
  const book = async (recurrenceCount: number, more: object = {}) =>
    test.api.book({ eventTypeId: eventType.id, startTime: nine, recurrenceCount, ...visitor, ...more }, guest)
  return { test, maya: test.as("maya"), eventTypeId: eventType.id, book }
}

async function openWith(
  userIds: readonly string[],
  settings: Settings = {},
  options: Parameters<typeof setup>[0] = {}
) {
  const test = (await setupTeam(weekdays, options)) as TestApp
  const eventTypeId = await openTeam(test, hostedBy(...userIds), { ...weekly, ...settings })
  await test.forget()
  const book = async (recurrenceCount: number, more: object = {}) =>
    test.api.book({ eventTypeId, startTime: nine, recurrenceCount, ...visitor, ...more }, guest)
  /** Puts something on someone's calendar. */
  const occupy = async (userId: string, startTime: Date) =>
    test.api.createEvent({ title: "Away", startTime, durationMinutes: 60, timeZone: "UTC", hosts: hostedBy(userId) })
  return { test, eventTypeId, book, occupy }
}

describe("booking an appointment several times", () => {
  it("makes one booking with all dates, and one message", async () => {
    const { test, maya, book } = await open()
    const booked = await book(4)
    expect(booked.booking).toMatchObject({ status: "confirmed", requestId: null })
    expect(startsOf(booked)).toEqual(["2027-01-11T09:00", "2027-01-18T09:00", "2027-01-25T09:00", "2027-02-01T09:00"])
    expect(new Set(booked.events.map(({ seriesId }) => seriesId)).size).toBe(1)
    const sent = await test.sent()
    expect(sent.map(({ type }) => type)).toEqual(["booking.confirmed"])
    // Its dates are one series, so that's what it names next to the booking.
    expect(test.heard.at(-1)?.subjects).toEqual([
      { subjectType: schedulingSubjectTypes.booking, subjectId: booked.booking.id },
      { subjectType: schedulingSubjectTypes.series, subjectId: booked.events[0]!.seriesId }
    ])
    expect((sent[0]!.data as Pick<Booked, "events">).events).toHaveLength(4)
    const { series } = await test.api.getSeries({ seriesId: booked.events[0]!.seriesId! }, maya)
    expect(series).toMatchObject({ title: "Therapy", bookedAsWhole: false })
    expect(series.recurrence).toContain("COUNT=4")
    await checkEverything(test)
  })

  it("stays at the same time of day when the clocks change", async () => {
    const { test, book } = await open({ availableDaysInFuture: 365 })
    const booked = await book(3, { startTime: at("2027-03-22T09:00") })
    // Summer time starts in London on March 28.
    expect(startsOf(booked)).toEqual(["2027-03-22T09:00", "2027-03-29T08:00", "2027-04-05T08:00"])
    await checkEverything(test)
  })

  it.each([
    ["first", "00:30"],
    ["second", "01:30"]
  ])("starts at the %s of two times that are both 1:30, on the night the clocks go back", async (_, time) => {
    const test = setup() as TestApp
    const maya = test.as("maya")
    const hosting = { hostId: "maya", hours: { SU: [["00:00", "04:00"]] }, timeZone: "Europe/London" } as const
    const eventType = await openForBooking(
      test,
      { ...weekly, intervalMinutes: 30, availableDaysInFuture: 365 },
      hosting
    )
    const startTime = at(`2027-10-31T${time}`)
    const asked = { eventTypeId: eventType.id, startTime, recurrenceCount: 3, ...visitor }
    const booked = await test.api.book(asked, guest)
    expect(startsOf(booked)).toEqual([`2027-10-31T${time}`, "2027-11-07T01:30", "2027-11-14T01:30"])
    const { series } = await test.api.getSeries({ seriesId: booked.events[0]!.seriesId! }, maya)
    expect(series).toMatchObject({ startTime, firstStartTime: startTime })
    await checkEverything(test)
  })

  it("only goes as far as the event type lets it", async () => {
    const { book } = await open({ maxOccurrences: 3 })
    expect(await refusal(book(4))).toBe("INVALID_INPUT")
    expect((await book(3)).events).toHaveLength(3)
    const { book: bookOnce } = await open({ recurrence: null, maxOccurrences: 1 })
    expect(await refusal(bookOnce(2))).toBe("INVALID_INPUT")
    expect((await bookOnce(1)).events).toMatchObject([{ seriesId: null }])
  })

  it("starts on a day that the event type repeats on", async () => {
    const { book } = await open({ recurrence: "FREQ=WEEKLY;BYDAY=TU,TH" })
    expect(await refusal(book(4))).toBe("INVALID_INPUT")
    const booked = await book(4, { startTime: at("2027-01-12T09:00") })
    expect(startsOf(booked).map((start) => start.slice(5, 10))).toEqual(["01-12", "01-14", "01-19", "01-21"])
  })

  it("holds the first date to the rules for one booking, and not the later ones", async () => {
    const { book } = await open({ availableDaysInFuture: 10 })
    expect((await book(4)).events).toHaveLength(4)
    expect(await refusal(book(4, { startTime: at("2027-01-18T10:00") }))).toBe("CLOSED")
    // Not one of the slots.
    expect(await refusal(book(4, { startTime: at("2027-01-11T09:10"), skipTaken: true }))).toBe("TAKEN")
    expect(await refusal(book(4, { startTime: at("2027-01-11T20:00"), skipTaken: true }))).toBe("TAKEN")
  })

  it("is all or nothing, and says which dates are taken", async () => {
    const { test, eventTypeId, book } = await open()
    for (const startTime of [at("2027-01-18T09:00"), at("2027-02-01T09:00")]) {
      await test.api.book({ eventTypeId, startTime, name: "Ann", email: "ann@client.test" }, guest)
    }
    await test.forget()
    expect(await refusal(book(4))).toBe("TAKEN")
    expect(await issuesOf(book(4))).toEqual(["2027-01-18T09:00", "2027-02-01T09:00"])
    expect(await test.sent()).toEqual([])
    const booked = await book(4, { skipTaken: true })
    expect(startsOf(booked)).toEqual(["2027-01-11T09:00", "2027-01-25T09:00"])
    // Nothing is left of these.
    expect(await refusal(book(4, { skipTaken: true, name: "Lee", email: "lee@client.test" }))).toBe("TAKEN")
    await checkEverything(test)
  })

  it("can leave out the first date when that's taken", async () => {
    const { test, eventTypeId, book } = await open()
    await test.api.book({ eventTypeId, startTime: nine, name: "Ann", email: "ann@client.test" }, guest)
    expect(await issuesOf(book(3))).toEqual(["2027-01-11T09:00"])
    const booked = await book(3, { skipTaken: true })
    expect(startsOf(booked)).toEqual(["2027-01-18T09:00", "2027-01-25T09:00"])
    const { series } = await test.api.getSeries({ seriesId: booked.events[0]!.seriesId! }, test.as("maya"))
    expect(series.lastStartTime).toEqual(at("2027-01-25T09:00"))
    await checkEverything(test)
  })

  it("doesn't put dates on top of each other", async () => {
    const test = setup() as TestApp
    const hours = Object.fromEntries(
      ["MO", "TU", "WE", "TH", "FR", "SA", "SU"].map((day) => [day, [["00:00", "24:00"]]])
    )
    const { id: eventTypeId } = await openForBooking(
      test,
      { title: "Retreat", durationMinutes: 24 * 60, bufferAfter: 30, recurrence: "FREQ=DAILY", maxOccurrences: 9 },
      { hours, timeZone: "UTC" }
    )
    const input = { eventTypeId, startTime: at("2027-01-11T00:00"), recurrenceCount: 4, ...visitor }
    expect(await issuesOf(test.api.book(input, guest))).toEqual(["2027-01-12T00:00", "2027-01-14T00:00"])
    const booked = await test.api.book({ ...input, skipTaken: true }, guest)
    expect(startsOf(booked)).toEqual(["2027-01-11T00:00", "2027-01-13T00:00"])
    await checkEverything(test)
  })

  it("answers with the same booking when it's sent again", async () => {
    const { test, book } = await open()
    const idempotencyKey = "one-key-for-all-dates"
    const [one, two] = await Promise.all([book(3, { idempotencyKey }), book(3, { idempotencyKey })])
    expect(two.booking.id).toBe(one.booking.id)
    expect((await book(3, { idempotencyKey })).events).toHaveLength(3)
    expect(await test.sent("booking.confirmed")).toHaveLength(1)
    await checkEverything(test)
  })

  it("asks once for all dates that a host has to confirm", async () => {
    const { test, maya, book } = await open({ requiresConfirmation: true })
    const { booking, events } = await book(3)
    expect(booking).toMatchObject({ status: "pending" })
    expect(events.map(({ status }) => status)).toEqual(["pending", "pending", "pending"])
    expect((await test.sent()).map(({ type }) => type)).toEqual(["booking.requested"])
    await test.forget()
    await test.api.answerRequest({ bookingId: booking.id, requestId: booking.requestId!, status: "confirmed" }, maya)
    expect((await test.sent()).map(({ type }) => type)).toEqual(["booking.confirmed"])
    const after = await test.api.getBooking({ bookingId: booking.id }, maya)
    expect(after.events.map(({ status }) => status)).toEqual(["confirmed", "confirmed", "confirmed"])
    await checkEverything(test)
  })

  it("lets one date be moved, and the rest be cancelled", async () => {
    const { test, book } = await open()
    const { booking, events, key } = await book(4)
    const ref = { bookingId: booking.id, key: key! }
    const moved = await test.api.rescheduleBooking(
      { ...ref, eventId: events[1]!.id, startTime: at("2027-01-19T11:00") },
      guest
    )
    expect(startsOf(moved)).toContain("2027-01-19T11:00")
    await test.forget()
    await test.api.cancelBooking({ ...ref, fromEventId: events[2]!.id }, guest)
    expect((await test.sent("booking.cancelled")).length).toBe(1)
    const after = await test.api.getBooking(ref, guest)
    expect(after.events.map(({ status }) => status)).toEqual(["confirmed", "confirmed", "cancelled", "cancelled"])
    await checkEverything(test)
  })
})

describe("who hosts every date", () => {
  it("is the same person, who's free on all of them", async () => {
    const { test, book, occupy } = await openWith(["ann", "ben", "cat"])
    await occupy("ann", at("2027-01-25T09:00"))
    await occupy("ben", at("2027-02-01T09:00"))
    const booked = await book(4)
    expect(hostsOf(booked)).toEqual([["cat"], ["cat"], ["cat"], ["cat"]])
    await checkEverything(test)
  })

  it("is whoever has the most dates, when nobody has them all", async () => {
    const { test, book, occupy } = await openWith(["ann", "ben"])
    await occupy("ann", at("2027-01-18T09:00"))
    await occupy("ann", at("2027-01-25T09:00"))
    await occupy("ben", at("2027-02-01T09:00"))
    expect(await issuesOf(book(4))).toEqual(["2027-02-01T09:00"])
    const booked = await book(4, { skipTaken: true })
    expect(hostsOf(booked)).toEqual([["ben"], ["ben"], ["ben"]])
    await checkEverything(test)
  })

  it("is someone else the next time", async () => {
    const { test, book } = await openWith(["ann", "ben", "cat"])
    const who: string[] = []
    for (const name of ["Bo", "Lee", "Mo"]) {
      const booked = await book(3, { name, email: `${name}@client.test` })
      who.push(...new Set(hostsOf(booked).flat()))
    }
    expect(who.sort()).toEqual(["ann", "ben", "cat"])
    await checkEverything(test)
  })

  it("is everyone when they all attend", async () => {
    const { test, book, occupy } = await openWith(["ann", "ben"], { availabilityMethod: "collective" })
    await occupy("ben", at("2027-01-18T09:00"))
    expect(await issuesOf(book(3))).toEqual(["2027-01-18T09:00"])
    const booked = await book(3, { skipTaken: true })
    expect(hostsOf(booked).map((userIds) => userIds.sort())).toEqual([
      ["ann", "ben"],
      ["ann", "ben"]
    ])
    await checkEverything(test)
  })

  it("can be picked by a manager, also over something else", async () => {
    const { test, eventTypeId, book, occupy } = await openWith(["ann", "ben"])
    await occupy("ben", at("2027-01-18T09:00"))
    const input = { eventTypeId, startTime: nine, recurrenceCount: 3, hostId: "ben", person: { name: "Bo" } }
    expect(await issuesOf(test.api.book(input, test.as("ada")))).toEqual(["2027-01-18T09:00"])
    const booked = await test.api.book({ ...input, allowConflicts: true }, test.as("ada"))
    expect(hostsOf(booked)).toEqual([["ben"], ["ben"], ["ben"]])
    expect(booked.overlaps).toMatchObject([{ userId: "ben" }])
    expect(await refusal(book(3, { hostId: "ben" }))).toBe("FORBIDDEN")
  })
})

describe("dates that others can book too", () => {
  it("joins the events that are there, and makes the others", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 2 })
    const first = await test.api.book(
      { eventTypeId, startTime: at("2027-01-18T09:00"), name: "Ann", email: "ann@client.test" },
      guest
    )
    const booked = await book(3)
    expect(booked.events[1]!.id).toBe(first.events[0]!.id)
    expect(booked.events.map(({ coming }) => coming)).toEqual([1, 2, 1])
    // The next one joins all three where there's room.
    const next = { name: "Lee", email: "lee@client.test" }
    expect(await refusal(book(3, next))).toBe("FULL")
    expect(await issuesOf(book(3, next))).toEqual(["2027-01-18T09:00"])
    const rest = await book(3, { ...next, skipTaken: true })
    expect(rest.events.map(({ id }) => id)).toEqual([booked.events[0]!.id, booked.events[2]!.id])
    await checkEverything(test)
  })

  it("stays with the hosts of what's there on the first date", async () => {
    const { test, eventTypeId, book } = await openWith(["ann", "ben", "cat"], { capacity: 5 })
    const first = await test.api.book({ eventTypeId, startTime: nine, name: "Ann", email: "ann@client.test" }, guest)
    const booked = await book(3)
    expect(hostsOf(booked)).toEqual([hostsOf(first)[0], hostsOf(first)[0], hostsOf(first)[0]])
    expect(booked.events[0]!.id).toBe(first.events[0]!.id)
    expect(booked.events[0]!.seriesId).toBeNull()
    await checkEverything(test)
  })

  it("keeps the dates that someone has already", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 3 })
    const sam = test.as("sam")
    const input = { eventTypeId, startTime: at("2027-01-18T09:00") }
    const before = await test.api.book(input, sam)
    const booked = await test.api.book({ eventTypeId, startTime: nine, recurrenceCount: 3 }, sam)
    expect(startsOf(booked)).toEqual(["2027-01-11T09:00", "2027-01-25T09:00"])
    expect(booked.booking.id).not.toBe(before.booking.id)
    // All of them are theirs now.
    await test.forget()
    const again = await test.api.book({ eventTypeId, startTime: nine, recurrenceCount: 3 }, sam)
    expect([before.booking.id, booked.booking.id]).toContain(again.booking.id)
    expect(await test.sent()).toEqual([])
    expect((await book(3)).events.map(({ coming }) => coming)).toEqual([2, 2, 2])
    await checkEverything(test)
  })
})

describe("people who come along every time", () => {
  const settings = { capacity: 4 }

  it("have one booking each with all dates", async () => {
    const { test, eventTypeId } = await openWith(["ann", "ben"], settings)
    const theo = test.as("theo")
    const booked = await test.api.book(
      { eventTypeId, startTime: nine, recurrenceCount: 3, attendeeIds: ["maya"] },
      theo
    )
    expect(booked.events.map(({ coming }) => coming)).toEqual([2, 2, 2])
    const { bookings } = await test.api.listBookings({}, test.as("maya"))
    expect(bookings).toHaveLength(1)
    expect(bookings[0]!.events).toHaveLength(3)
    await checkEverything(test)
  })

  it("get their place where they were invited before", async () => {
    const { test, eventTypeId } = await openWith(["ann"], settings)
    const [theo, ada] = [test.as("theo"), test.as("ada")]
    const startTime = at("2027-01-18T09:00")
    const there = await test.api.book({ eventTypeId, startTime }, theo)
    const eventId = there.events[0]!.id
    const { bookings } = await test.api.invite({ eventId, people: [{ userId: "maya" }] }, ada)
    const input = { eventTypeId, startTime: nine, recurrenceCount: 3, attendeeIds: ["maya"] }
    await test.api.updateEvent({ eventId, capacity: 1 }, ada)
    expect(await issuesOf(test.api.book(input, theo))).toEqual(["2027-01-18T09:00"])
    await test.api.updateEvent({ eventId, capacity: 4 }, ada)
    const booked = await test.api.book(input, theo)
    expect(startsOf(booked)).toEqual(["2027-01-11T09:00", "2027-01-25T09:00"])
    const { attendees } = await test.api.listAttendees({ eventId, search: "maya" }, ada)
    expect(attendees).toMatchObject([{ status: "confirmed", bookingId: bookings[0]!.id }])
    // Someone who isn't there yet can't be added to a date that they have.
    expect(await refusal(test.api.book({ ...input, attendeeIds: ["priya"] }, theo))).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("can be more than there are seats when a host brings them", async () => {
    const { test, eventTypeId } = await openWith(["ann"], { capacity: 1 }, { limits: { peoplePerEvent: 3 } })
    await test.api.book({ eventTypeId, startTime: at("2027-01-18T09:00"), ...visitor }, guest)
    const input = {
      eventTypeId,
      startTime: nine,
      recurrenceCount: 2,
      person: { name: "Dee" },
      attendeeIds: ["maya"]
    }
    const ada = test.as("ada")
    expect(await issuesOf(test.api.book(input, ada))).toEqual(["2027-01-11T09:00", "2027-01-18T09:00"])
    const booked = await test.api.book({ ...input, allowConflicts: true }, ada)
    expect(booked.events.map(({ coming }) => coming)).toEqual([2, 3])
    const more = { ...input, person: { name: "Lee" }, attendeeIds: ["theo"], allowConflicts: true }
    expect(await refusal(test.api.book(more, ada))).toBe("FULL")
    const crowded = new Set(booked.events.map(({ id }) => id))
    await checkEverything(test, { all: new Set(), over: new Set(), crowded })
  })

  it("have to be free on every date", async () => {
    const { test, eventTypeId, occupy } = await openWith(["ann", "ben"], settings)
    await occupy("maya", at("2027-01-18T09:30"))
    const theo = test.as("theo")
    const input = { eventTypeId, startTime: nine, recurrenceCount: 3, attendeeIds: ["maya"] }
    expect(await issuesOf(test.api.book(input, theo))).toEqual(["2027-01-18T09:00"])
    const booked = await test.api.book({ ...input, skipTaken: true }, theo)
    expect(startsOf(booked)).toEqual(["2027-01-11T09:00", "2027-01-25T09:00"])
    await checkEverything(test)
  })
})

describe("many dates at once", () => {
  it("fit in what Cloudflare D1 allows per request", async () => {
    const { test, eventTypeId } = await openWith(["ann", "ben", "cat", "dan", "eli"], {
      maxOccurrences: 365,
      recurrence: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"
    })
    const counted = limitQueries(test.database, 50)
    const { result, queries } = await counted(async () =>
      test.api.book({ eventTypeId, startTime: nine, recurrenceCount: 250, ...visitor }, guest)
    )
    expect(result.events.length).toBe(250)
    expect(queries).toBeLessThanOrEqual(50)
    await checkEverything(test)
  })

  it("end together, with everyone who came along, within the same", async () => {
    const { test, eventTypeId } = await openWith(["ann", "ben"], {
      maxOccurrences: 365,
      recurrence: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"
    })
    const [theo, ada] = [test.as("theo"), test.as("ada")]
    const input = { eventTypeId, startTime: nine, recurrenceCount: 250, attendeeIds: ["maya"] }
    const { booking, events } = await test.api.book(input, theo)
    await test.api.invite({ eventId: events[100]!.id, people: [{ email: "guest@client.test" }] }, ada)
    await test.forget()
    const { bookingId, fromEventId } = { bookingId: booking.id, fromEventId: events[50]!.id }
    const counted = limitQueries(test.database, 50)
    let delivery: Promise<unknown> = Promise.resolve()
    const waitUntil = (promise: Promise<unknown>) => void (delivery = promise)
    const { result, queries } = await counted(async () =>
      test.api.cancelBooking({ bookingId, fromEventId }, { ...theo, waitUntil })
    )
    await delivery
    expect(queries).toBeLessThanOrEqual(50)
    expect(result.events.map(({ status }) => status)).toEqual([
      ...Array.from({ length: 50 }, () => "confirmed"),
      ...Array.from({ length: 200 }, () => "cancelled")
    ])
    const sent = await test.sent()
    expect(sent.map(({ type }) => type)).toEqual(["booking.cancelled"])
    const { data } = sent[0] as { data: { events: unknown[]; people: { email: string | null }[] } }
    expect(data.events).toHaveLength(200)
    expect(data.people.filter(({ email }) => email === "guest@client.test")).toHaveLength(1)
    await checkEverything(test)
  })

  it("don't get in each other's way when several people book them together", async () => {
    vi.useRealTimers()
    const { test, book } = await openWith(["ann", "ben", "cat"], { availableDaysInFuture: 1830 })
    const startTime = at("2030-01-07T09:00")
    const people = ["Bo", "Lee", "Mo", "Kim", "Jo"]
    const answers = await Promise.allSettled(
      people.map(async (name) => book(4, { startTime, name, email: `${name}@client.test` }))
    )
    const booked = answers.flatMap((one) => (one.status === "fulfilled" ? [one.value] : []))
    expect(booked).toHaveLength(3)
    expect(new Set(booked.flatMap((one) => hostsOf(one).flat())).size).toBe(3)
    await checkEverything(test)
  })
})
