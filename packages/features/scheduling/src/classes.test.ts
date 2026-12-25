// Events that hosts make, and times that several people book.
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
  visit,
  visitor,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"
import type { SchedulingOptions } from "./index.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")
const tuesday = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Booked = Awaited<ReturnType<TestApp["api"]["book"]>>

/** Puts a class of three seats on Tuesday at ten, which Maya hosts and anyone sees. */
async function openClass(test: TestApp, settings: Partial<NewEvent> = {}) {
  const { event } = await test.api.createEvent(
    { title: "Beginner epee", startTime: ten, durationMinutes: 60, capacity: 3, isPublic: true, ...settings },
    test.as("maya")
  )
  return event
}

const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

const join = async (test: TestApp, eventId: string, name: string, more: object = {}) =>
  test.api.book({ eventId, ...typed(name), ...more }, guest)

/** What someone without an account sends to change their booking. */
const refOf = ({ booking, events, key }: Booked) => ({
  bookingId: booking.id,
  eventId: events[0]!.id,
  key: key ?? ""
})

describe("an event that a host makes", () => {
  it("is on the calendar, and people sign up for it", async () => {
    const test = setup()
    const made = await test.api.createEvent(
      { title: "Beginner epee", startTime: ten, durationMinutes: 60, capacity: 3, isPublic: true },
      test.as("maya")
    )
    expect(made).toMatchObject({
      event: {
        title: "Beginner epee",
        status: "scheduled",
        eventTypeId: null,
        orgId: "acme",
        startTime: ten,
        endTime: eleven,
        hosts: [{ userId: "maya", name: "Maya Chen" }],
        coming: 0,
        seatsLeft: 3,
        booking: null
      },
      // They can add someone.
      viewer: { role: "host", canManage: true, canBook: true },
      overlaps: []
    })
    const booked = await join(test, made.event.id, "Bo")
    expect(booked.booking).toMatchObject({ status: "confirmed", isInvited: false, orgId: "acme" })
    expect(booked.events).toMatchObject([
      { id: made.event.id, title: "Beginner epee", status: "confirmed", answer: "yes", coming: 1, seatsLeft: 2 }
    ])
    expect((await test.api.getEvent({ eventId: made.event.id }, test.as("maya"))).event).toMatchObject({
      coming: 1,
      seatsLeft: 2
    })
    expect((await test.sent()).map(({ type }) => type)).toEqual(["event.created", "booking.confirmed"])
    expect((await test.sent("event.created"))[0]?.data).toMatchObject({ event: { id: made.event.id }, people: [] })
    checkEverything(test)
  })

  it("takes the app's own defaults, and as many people as the app allows without a capacity", async () => {
    const test = setup({ defaults: { event: { durationMinutes: 90, location: "Salle A", showAttendees: true } } })
    const { event } = await test.api.createEvent({ title: "Open day", startTime: ten }, test.as("maya"))
    expect(event).toMatchObject({
      endTime: at("2027-01-05T11:30"),
      location: "Salle A",
      showAttendees: true,
      capacity: null,
      seatsLeft: 1000,
      minimumBookingNotice: 0
    })
  })

  it("reads a local time in the zone it's given, or in the first host's own", async () => {
    const test = setup()
    await openForBooking(test, {}, { timeZone: "America/New_York" })
    const make = async (input: object) =>
      test.api.createEvent({ title: "Class", startTime: "2027-03-15T18:00", ...input }, test.as("maya"))
    expect((await make({})).event).toMatchObject({ startTime: at("2027-03-15T22:00"), timeZone: "America/New_York" })
    expect((await make({ timeZone: "Europe/Paris" })).event.startTime).toEqual(at("2027-03-15T17:00"))
    // The clocks skip that hour in New York.
    expect(await refusal(make({ startTime: "2027-03-14T02:30" }))).toBe("INVALID_INPUT")
  })

  it("is only for whoever manages it, with hosts from the organization, and ahead", async () => {
    const test = setup()
    const make = async (input: object, caller: object) =>
      test.api.createEvent({ title: "Class", startTime: ten, ...input }, caller)
    expect(await refusal(make({}, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(make({}, test.as("anon")))).toBe("FORBIDDEN")
    expect(await refusal(make({ hosts: hostedBy("theo") }, test.as("maya")))).toBe("FORBIDDEN")
    expect(await refusal(make({ hosts: hostedBy("gus") }, test.as("ada")))).toBe("INVALID_INPUT")
    expect(await refusal(make({ orgId: "globex" }, test.as("ada")))).toBe("INVALID_INPUT")
    expect(await refusal(make({ startTime: at("2027-01-04T08:00") }, test.as("maya")))).toBe("CLOSED")
    expect(await refusal(make({}, {}))).toBe("INVALID_INPUT")
    const { event } = await make({ hosts: hostedBy("maya", "theo") }, test.as("ada"))
    expect(event.hosts.map(({ userId }) => userId).sort()).toEqual(["maya", "theo"])
    expect((await make({ hosts: hostedBy("maya"), orgId: "acme" }, {})).event.orgId).toBe("acme")
    // Hal works alone, without an organization.
    expect((await make({}, test.as("hal"))).event.orgId).toBeNull()
  })

  it("says whether someone can make one", async () => {
    const test = setup()
    const canCreate = async (caller: object, input: object = {}) => (await test.api.listEvents(input, caller)).canCreate
    expect(await canCreate(test.as("maya"))).toBe(true)
    expect(await canCreate(test.as("anon"))).toBe(false)
    expect(await canCreate(guest, { orgId: "acme" })).toBe(false)
  })

  it("lists what its hosts have on already, and is made all the same", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const booked = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const { event, overlaps } = await test.api.createEvent(
      { title: "Class", startTime: ten, durationMinutes: 60 },
      test.as("maya")
    )
    expect(overlaps).toMatchObject([
      { userId: "maya", startTime: ten, eventId: booked.events[0]!.id, forEventId: event.id }
    ])
  })

  it("keeps its hosts' time, whoever signs up or leaves", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const isOpen = async (time: Date) =>
      (await test.api.getAvailability({ eventTypeId, ...tuesday }, guest)).slots.some(
        ({ startTime }) => startTime.getTime() === time.getTime()
      )
    expect(await isOpen(ten)).toBe(true)
    const { id: eventId } = await openClass(test)
    expect(await isOpen(ten)).toBe(false)
    expect(await isOpen(eleven)).toBe(true)
    expect(await refusal(test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest))).toBe("TAKEN")
    const { bookingId, key } = refOf(await join(test, eventId, "Bo"))
    await test.api.cancelBooking({ bookingId, key }, guest)
    expect((await test.api.getEvent({ eventId }, test.as("maya"))).event).toMatchObject({
      status: "scheduled",
      coming: 0,
      seatsLeft: 3
    })
    expect(await isOpen(ten)).toBe(false)
    checkEverything(test)
  })

  it("is only seen and booked by those the app lets", async () => {
    const seen: unknown[] = []
    const test = setup({
      canView: ({ actor, type }) => {
        seen.push(type)
        return actor?.userId === "nina" ? { hostId: "maya" } : actor?.orgId === "acme"
      },
      canBook: ({ actor, event }) => event === undefined || event.title !== "Members only" || actor?.userId === "priya",
      canBookWhenShared: ({ share }) => (share.metadata as { canBook: boolean }).canBook
    })
    const { id: eventId } = await openClass(test, { isPublic: false })
    const book = async (caller: object) => refusal(test.api.book({ eventId, ...visitor }, caller))
    expect(await book(guest)).toBe("NOT_FOUND")
    expect(await book(test.as("sam"))).toBe("NOT_FOUND")
    expect((await test.api.getEvent({ eventId }, test.as("nina"))).viewer).toMatchObject({ role: null, canBook: true })
    expect((await test.api.listEvents({ mine: true }, test.as("theo"))).events.map(({ id }) => id)).toEqual([])
    expect((await test.api.listEvents({}, test.as("theo"))).events.map(({ id }) => id)).toEqual([eventId])
    expect(seen).toContain("event")
    // A link shows it, and lets someone book when the app says so.
    const link = { subjectType: "scheduling.event", subjectId: eventId }
    // Signing in could be what's missing.
    expect(await book({ request: visit([link]) })).toBe("UNAUTHENTICATED")
    const shared = { request: visit([{ ...link, canBook: true }]) }
    expect((await test.api.book({ eventId, ...visitor }, shared)).booking.status).toBe("confirmed")
    const { id: members } = await openClass(test, { title: "Members only" })
    expect(await refusal(test.api.book({ eventId: members }, test.as("theo")))).toBe("FORBIDDEN")
    expect((await test.api.getEvent({ eventId: members }, test.as("theo"))).viewer.canBook).toBe(false)
    expect((await test.api.book({ eventId: members }, test.as("priya"))).booking.status).toBe("confirmed")
  })
})

describe("signing up", () => {
  it("stops when it's full, and goes on when someone leaves", async () => {
    const test = setup()
    const { id: eventId } = await openClass(test, { capacity: 2 })
    const first = await join(test, eventId, "Ann")
    await join(test, eventId, "Bo")
    expect(await refusal(join(test, eventId, "Cy"))).toBe("FULL")
    expect((await test.api.getEvent({ eventId }, guest)).viewer.canBook).toBe(false)
    const { bookingId, key } = refOf(first)
    await test.api.cancelBooking({ bookingId, key }, guest)
    expect((await join(test, eventId, "Cy")).events[0]).toMatchObject({ coming: 2, seatsLeft: 0 })
    checkEverything(test)
  })

  it("lets a host add someone, also when it's full, and up to the most the app allows", async () => {
    const test = setup({ limits: { peoplePerEvent: 3 } })
    const { id: eventId } = await openClass(test, { capacity: 1 })
    await join(test, eventId, "Ann")
    const add = async (input: object, caller: object = test.as("maya")) =>
      test.api.book({ eventId, person: { name: "Dee" }, ...input }, caller)
    expect(await refusal(add({}))).toBe("FULL")
    expect(await refusal(add({ allowConflicts: true }, test.as("theo")))).toBe("FORBIDDEN")
    expect(await refusal(join(test, eventId, "Bo", { allowConflicts: true }))).toBe("FORBIDDEN")
    const added = await add({ allowConflicts: true })
    expect(added).toMatchObject({ key: null, booking: { name: "Dee", email: null }, events: [{ coming: 2 }] })
    expect((await add({ person: { userId: "priya" }, allowConflicts: true })).booking.userId).toBe("priya")
    expect(await refusal(add({ allowConflicts: true }))).toBe("FULL")
    checkEverything(test, { all: new Set(), over: new Set(), crowded: new Set([eventId]) })
  })

  it("lets a host add someone they invited before too, when it's full", async () => {
    const test = setup({ limits: { peoplePerEvent: 2 } })
    const { id: eventId } = await openClass(test, { capacity: 1 })
    const maya = test.as("maya")
    const people = [{ userId: "priya" }, { userId: "theo" }]
    const { bookings } = await test.api.invite({ eventId, people }, maya)
    await join(test, eventId, "Ann")
    const add = async (userId: string, more: object = {}) =>
      test.api.book({ eventId, person: { userId }, ...more }, maya)
    expect(await refusal(add("priya"))).toBe("FULL")
    expect(await refusal(test.api.book({ eventId }, test.as("priya")))).toBe("FULL")
    const added = await add("priya", { allowConflicts: true })
    expect(added).toMatchObject({ booking: { id: bookings[0]!.id, status: "confirmed" }, events: [{ coming: 2 }] })
    // Nobody goes past the most that the app allows.
    expect(await refusal(add("theo", { allowConflicts: true }))).toBe("FULL")
    checkEverything(test, { all: new Set(), over: new Set(), crowded: new Set([eventId]) })
  })

  it("follows when sign-up is open, which its hosts aren't held to", async () => {
    const test = setup()
    const { id: eventId } = await openClass(test, {
      capacity: 4,
      opensAt: at("2027-01-04T12:00"),
      closesAt: at("2027-01-05T09:00"),
      minimumBookingNotice: 120
    })
    const book = async () => refusal(join(test, eventId, "Ann"))
    const canBook = async () => (await test.api.getEvent({ eventId }, guest)).viewer.canBook
    expect(await book()).toBe("CLOSED")
    expect(await canBook()).toBe(false)
    const add = async (name: string) => test.api.book({ eventId, person: { name } }, test.as("maya"))
    expect((await add("Early")).booking.status).toBe("confirmed")
    vi.setSystemTime(at("2027-01-04T12:00"))
    expect(await canBook()).toBe(true)
    expect((await join(test, eventId, "Ann")).booking.status).toBe("confirmed")
    await test.api.invite({ eventId, people: [{ userId: "priya" }] }, test.as("maya"))
    vi.setSystemTime(at("2027-01-05T08:01"))
    expect(await book()).toBe("CLOSED")
    vi.setSystemTime(at("2027-01-05T09:00"))
    expect(await book()).toBe("CLOSED")
    // Someone can walk in once it has started.
    vi.setSystemTime(at("2027-01-05T10:20"))
    expect((await add("Late")).events[0]).toMatchObject({ coming: 3 })
    // So can someone who was invited and never answered, once a host lets them in.
    expect(await refusal(test.api.book({ eventId }, test.as("priya")))).toBe("CLOSED")
    const invited = await test.api.book({ eventId, person: { userId: "priya" } }, test.as("maya"))
    expect(invited.events[0]).toMatchObject({ status: "confirmed", coming: 4 })
    checkEverything(test)
  })

  it("gives someone with an account one place, and someone without one as many as they ask for", async () => {
    const test = setup()
    const { id: eventId } = await openClass(test)
    const first = await test.api.book({ eventId }, test.as("sam"))
    await test.forget()
    const again = await test.api.book({ eventId, name: "Other" }, test.as("sam"))
    expect(again.booking).toMatchObject({ id: first.booking.id, name: "Sam Reyes" })
    expect(await test.sent()).toEqual([])
    expect((await test.api.getEvent({ eventId }, test.as("sam"))).viewer).toMatchObject({
      role: "attendee",
      bookingId: first.booking.id,
      canBook: false
    })
    await join(test, eventId, "Ann")
    expect((await join(test, eventId, "Ann")).events[0]).toMatchObject({ coming: 3, seatsLeft: 0 })
    // Once it's full, whoever has a place still gets that.
    expect((await test.api.book({ eventId }, test.as("sam"))).booking.id).toBe(first.booking.id)
    checkEverything(test)
  })

  it("books once with one key, however often it's sent", async () => {
    const test = setup()
    const { id: eventId } = await openClass(test, { capacity: 1 })
    const idempotencyKey = crypto.randomUUID()
    const sent = async (name = "Ann") => join(test, eventId, name, { idempotencyKey })
    const [one, two] = await Promise.all([sent(), sent()])
    expect(two.booking.id).toBe(one.booking.id)
    expect((await sent()).key).toBe(one.key)
    expect(await refusal(sent("Bo"))).toBe("CONFLICT")
  })

  it("won't sign someone up for a time they haven't seen", async () => {
    const test = setup()
    const { id: eventId } = await openClass(test)
    await test.api.updateEvent({ eventId, startTime: eleven }, test.as("maya"))
    expect(await refusal(join(test, eventId, "Ann", { startTime: ten }))).toBe("CONFLICT")
    expect((await join(test, eventId, "Ann", { startTime: eleven })).events[0]?.startTime).toEqual(eleven)
  })

  it("doesn't let anyone into a call that someone booked", async () => {
    const test = setup({ canViewBooking: () => true })
    const { id: eventTypeId } = await openForBooking(test)
    const { events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const eventId = events[0]!.id
    expect(await refusal(join(test, eventId, "Ann"))).toBe("NOT_FOUND")
    expect(await refusal(test.api.book({ eventId, person: { name: "Ann" } }, test.as("maya")))).toBe("CONFLICT")
    expect(await refusal(join(test, "nothing", "Ann"))).toBe("NOT_FOUND")
  })

  it("checks what's asked with it, and lets the app's hook change or refuse it", async () => {
    const test = setup({
      hooks: {
        before: {
          createEvent: ({ input }) => ({ ...input, title: `${input.title} (new)` }),
          book: ({ input, event }) => {
            if (event?.title === "Beginner epee (new)" && input.name === "Mallory") {
              throw new TypeError("Not Mallory.")
            }
            return { ...input, name: `${input.name}!` }
          }
        }
      }
    })
    const { id: eventId, title } = await openClass(test)
    expect(title).toBe("Beginner epee (new)")
    expect(await refusal(join(test, eventId, "Mallory"))).toBe("REJECTED_BY_HOOK")
    expect((await join(test, eventId, "Ann")).booking.name).toBe("Ann!")
    const other = { eventId, eventTypeId: "x", startTime: ten, ...visitor }
    expect(await refusal(test.api.book(other as never, guest))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.book({ ...visitor } as never, guest))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.book({ eventId }, guest))).toBe("INVALID_INPUT")
  })

  it("waits for a host when the event asks for that, and holds the seat meanwhile", async () => {
    const test = setup()
    const { id: eventId } = await openClass(test, { capacity: 2, requiresConfirmation: true, confirmWithin: 60 })
    const ann = await join(test, eventId, "Ann")
    const bo = await join(test, eventId, "Bo")
    expect(ann.booking.status).toBe("pending")
    expect(ann.events[0]).toMatchObject({ coming: 0, seatsLeft: 1, answerBy: at("2027-01-04T09:00") })
    expect(await refusal(join(test, eventId, "Cy"))).toBe("FULL")
    checkEverything(test)
    const answer = async ({ booking }: Booked, status: "confirmed" | "declined") =>
      test.api.answerRequest({ bookingId: booking.id, requestId: booking.requestId!, status }, test.as("maya"))
    expect((await answer(ann, "confirmed")).events[0]).toMatchObject({ status: "confirmed", coming: 1, seatsLeft: 0 })
    await answer(bo, "declined")
    const cy = await join(test, eventId, "Cy")
    checkEverything(test)
    // Nobody answers this one, so the seat is free from that moment on.
    vi.setSystemTime(at("2027-01-04T09:00"))
    expect((await test.api.getEvent({ eventId }, guest)).event).toMatchObject({ coming: 1, seatsLeft: 1 })
    expect((await test.api.getBooking({ bookingId: cy.booking.id, key: cy.key! }, guest)).booking.status).toBe(
      "declined"
    )
    // Whoever a host adds doesn't wait.
    const added = await test.api.book({ eventId, person: { name: "Dee" } }, test.as("maya"))
    expect(added.booking.status).toBe("confirmed")
    await test.app.deliverEvents()
    expect((await test.api.getEvent({ eventId }, guest)).event).toMatchObject({ status: "scheduled", coming: 2 })
    checkEverything(test)
  })

  it("lets nobody new in after the capacity drops, until there's room", async () => {
    const test = setup()
    const { id: eventId } = await openClass(test, { capacity: 12 })
    const people = []
    for (let index = 0; index < 10; index += 1) {
      people.push(refOf(await join(test, eventId, `P${index}`)))
    }
    const { event } = await test.api.updateEvent({ eventId, capacity: 8 }, test.as("maya"))
    expect(event).toMatchObject({ coming: 10, capacity: 8, seatsLeft: 0 })
    for (const { bookingId, key } of people.slice(0, 2)) {
      await test.api.cancelBooking({ bookingId, key }, guest)
      expect(await refusal(join(test, eventId, "New"))).toBe("FULL")
    }
    await test.api.cancelBooking({ bookingId: people[2]!.bookingId, key: people[2]!.key }, guest)
    expect((await join(test, eventId, "New")).events[0]).toMatchObject({ coming: 8, seatsLeft: 0 })
    checkEverything(test)
  })
})

describe("a host who changes a class", () => {
  const withPeople = async (options: SchedulingOptions = {}, settings: Partial<NewEvent> = {}) => {
    const test = setup(options) as TestApp
    const event = await openClass(test, settings)
    const ann = await join(test, event.id, "Ann")
    vi.setSystemTime(Date.now() + 1)
    const sam = await test.api.book({ eventId: event.id }, test.as("sam"))
    vi.setSystemTime(Date.now() + 1)
    return { test, eventId: event.id, ann, sam }
  }
  const openBooking = async (test: TestApp, { booking, key }: Booked) =>
    test.api.getBooking({ bookingId: booking.id, key: key ?? "" }, guest)

  it("moves everyone in it, and tells them once", async () => {
    const { test, eventId, ann, sam } = await withPeople()
    await test.forget()
    await test.api.updateEvent({ eventId, startTime: eleven, reason: "Hall is taken" }, test.as("maya"))
    expect((await openBooking(test, ann)).events).toMatchObject([
      { startTime: eleven, status: "confirmed", reason: "Hall is taken" }
    ])
    expect((await test.sent()).map(({ type }) => type)).toEqual(["event.updated", "event.rescheduled"])
    const [message] = await test.sent("event.rescheduled")
    expect(message?.data).toMatchObject({
      event: { id: eventId, startTime: eleven.toISOString(), previousStartTime: ten.toISOString() },
      people: [
        { bookingId: ann.booking.id, name: "Ann", email: "ann@client.test", status: "confirmed" },
        { bookingId: sam.booking.id, userId: "sam", status: "confirmed" }
      ],
      reason: "Hall is taken"
    })
    checkEverything(test)
  })

  it("gives a place to whoever was waiting when they pick another time", async () => {
    const { test, eventId, ann } = await withPeople({}, { requiresConfirmation: true })
    expect((await openBooking(test, ann)).booking.status).toBe("pending")
    await test.forget()
    await test.api.updateEvent({ eventId, startTime: eleven }, test.as("maya"))
    expect((await openBooking(test, ann)).events[0]).toMatchObject({ status: "confirmed", coming: 2 })
    expect(await test.sent("booking.confirmed")).toMatchObject([
      { data: { events: [{ previousStatus: "pending" }] } },
      { data: { events: [{ previousStatus: "pending" }] } }
    ])
    checkEverything(test)
  })

  it("cancels it for everyone, and brings back whoever is still there", async () => {
    const { test, eventId, ann, sam } = await withPeople()
    const priya = await test.api.book({ eventId, person: { userId: "priya" } }, test.as("maya"))
    await test.forget()
    await test.api.cancelEvent({ eventId, reason: "Snow" }, test.as("maya"))
    expect((await openBooking(test, ann)).events[0]).toMatchObject({ status: "cancelled", reason: "Snow", coming: 0 })
    expect(await test.sent()).toMatchObject([
      {
        type: "event.cancelled",
        data: { reason: "Snow", people: [{}, {}, {}].map(() => ({ status: "cancelled", previousStatus: "confirmed" })) }
      }
    ])
    checkEverything(test)
    expect(await refusal(join(test, eventId, "Late"))).toBe("CONFLICT")
    // One gives up their place meanwhile.
    await test.api.cancelBooking({ bookingId: sam.booking.id }, test.as("sam"))
    await test.forget()
    const { event } = await test.api.updateEvent({ eventId, status: "scheduled" }, test.as("maya"))
    expect(event).toMatchObject({ status: "scheduled", coming: 2, seatsLeft: 1, reason: null })
    expect((await openBooking(test, ann)).booking.status).toBe("confirmed")
    expect((await test.api.getBooking({ bookingId: sam.booking.id }, test.as("sam"))).booking.status).toBe("cancelled")
    expect((await test.sent("event.updated"))[0]?.data).toMatchObject({
      changed: ["status"],
      people: [{ bookingId: ann.booking.id }, { bookingId: priya.booking.id }]
    })
    checkEverything(test)
  })

  it("brings back a class that nobody signed up for", async () => {
    const test = setup()
    const { id: eventId } = await openClass(test)
    await test.api.cancelEvent({ eventId }, test.as("maya"))
    const { event } = await test.api.updateEvent({ eventId, status: "scheduled" }, test.as("maya"))
    expect(event).toMatchObject({ status: "scheduled", seatsLeft: 3 })
    checkEverything(test)
  })

  it("can swap its host, and the people stay", async () => {
    const { test, eventId, ann } = await withPeople()
    const { event } = await test.api.updateEvent({ eventId, hosts: hostedBy("theo") }, test.as("ada"))
    expect(event).toMatchObject({ hosts: [{ userId: "theo" }], coming: 2 })
    expect((await openBooking(test, ann)).events[0]?.hosts).toMatchObject([{ userId: "theo" }])
    checkEverything(test)
  })

  it("reminds everyone who's in it, and nobody who waits for a yes", async () => {
    const { test, eventId } = await withPeople({}, { reminders: [{ recipient: "attendees", minutesBeforeEvent: 60 }] })
    await test.goTo(at("2027-01-05T09:00"))
    expect(await test.sent("event.reminder")).toMatchObject([
      { data: { event: { id: eventId }, people: [{ name: "Ann" }, { userId: "sam" }] } }
    ])
  })
})

describe("a time that several people book", () => {
  const open = async (settings: object = {}, options: SchedulingOptions = {}) => {
    const test = setup(options) as TestApp
    const { id: eventTypeId } = await openForBooking(test, { title: "Open mat", capacity: 3, ...settings })
    const book = async (name: string, startTime = ten, more: object = {}) =>
      test.api.book({ eventTypeId, startTime, ...typed(name), ...more }, guest)
    const slots = async (input: object = {}, caller: object = guest) =>
      (await test.api.getAvailability({ eventTypeId, ...tuesday, ...input }, caller)).slots
    const seatsAt = async (time: Date, input: object = {}) =>
      (await slots(input)).find(({ startTime }) => startTime.getTime() === time.getTime())?.seatsLeft
    return { test, eventTypeId, book, slots, seatsAt }
  }

  it("has a seat for each, in one event", async () => {
    const { test, book, seatsAt } = await open()
    expect(await seatsAt(ten)).toBe(3)
    const ann = await book("Ann")
    expect(ann.events[0]).toMatchObject({ title: "Open mat", capacity: 3, coming: 1, seatsLeft: 2 })
    expect(await seatsAt(ten)).toBe(2)
    const bo = await book("Bo")
    expect(bo.events[0]!.id).toBe(ann.events[0]!.id)
    expect(await seatsAt(eleven)).toBe(3)
    await book("Cy")
    expect(await seatsAt(ten)).toBeUndefined()
    expect(await refusal(book("Dee"))).toBe("FULL")
    // Nobody sees who else is there, or whose booking made it.
    const { event } = await test.api.getEvent({ eventId: ann.events[0]!.id }, test.as("maya"))
    expect(event).toMatchObject({ booking: null, coming: 3, seatsLeft: 0 })
    checkEverything(test)
  })

  it("is free again when the last one leaves", async () => {
    const { test, book, seatsAt } = await open()
    const [ann, bo] = [refOf(await book("Ann")), refOf(await book("Bo"))]
    await test.api.cancelBooking({ bookingId: ann.bookingId, key: ann.key }, guest)
    expect(await seatsAt(ten)).toBe(2)
    checkEverything(test)
    await test.forget()
    await test.api.cancelBooking({ bookingId: bo.bookingId, key: bo.key }, guest)
    expect(await seatsAt(ten)).toBe(3)
    expect((await test.api.getEvent({ eventId: ann.eventId }, test.as("maya"))).event.status).toBe("cancelled")
    expect((await test.sent()).map(({ type }) => type)).toEqual(["booking.cancelled"])
    checkEverything(test)
    // The next one gets an event of their own.
    expect((await book("Cy")).events[0]!.id).not.toBe(ann.eventId)
  })

  it("has the seats of another host too, once the first event is full", async () => {
    const test = await setupTeam()
    const eventTypeId = await openTeam(test, hostedBy("ann", "ben"), { capacity: 2 })
    const book = async (name: string) => {
      vi.setSystemTime(Date.now() + 1)
      const { events } = await test.api.book({ eventTypeId, startTime: ten, ...typed(name) }, guest)
      return { id: events[0]!.id, host: events[0]!.hosts[0]!.userId }
    }
    const made = [await book("A"), await book("B"), await book("C"), await book("D")]
    expect(made[1]).toEqual(made[0])
    expect(made[3]).toEqual(made[2])
    expect(new Set(made.map(({ host }) => host)).size).toBe(2)
    expect(await refusal(book("E"))).toBe("FULL")
    // At a desk, someone asks for one host's times.
    const { slots } = await test.api.getAvailability({ eventTypeId, ...tuesday, hostId: "ann" }, test.as("ada"))
    expect(slots.some(({ startTime }) => startTime.getTime() === ten.getTime())).toBe(false)
    checkEverything(test)
  })

  it("gives someone with an account one place at a time", async () => {
    const { test, eventTypeId } = await open()
    const book = async () => test.api.book({ eventTypeId, startTime: ten }, test.as("sam"))
    const first = await book()
    expect((await book()).booking.id).toBe(first.booking.id)
    checkEverything(test)
  })

  it("gives someone who was invited by their address that place", async () => {
    const { test, eventTypeId, book, seatsAt } = await open({ capacity: 4 })
    const { events } = await book("Ann")
    const eventId = events[0]!.id
    const { bookings } = await test.api.invite({ eventId, people: [{ email: "sam@client.test" }] }, test.as("maya"))
    const own = await test.api.book({ eventTypeId, startTime: ten }, test.as("sam"))
    expect(own.booking).toMatchObject({ id: bookings[0]!.id, status: "confirmed" })
    expect(await seatsAt(ten)).toBe(2)
    // The same when the front desk books for someone.
    const asked = await test.api.invite({ eventId, people: [{ email: "priya@acme.test" }] }, test.as("maya"))
    const person = { userId: "priya" }
    const byDesk = await test.api.book({ eventTypeId, startTime: ten, person }, test.as("maya"))
    expect(byDesk.booking).toMatchObject({ id: asked.bookings[0]!.id, status: "confirmed" })
    expect((await test.api.book({ eventId, person }, test.as("maya"))).booking.id).toBe(byDesk.booking.id)
    // An address that nobody checked could be anyone's.
    const other = await test.api.book({ eventTypeId, startTime: ten }, test.as("eve"))
    expect(other.booking.id).not.toBe(own.booking.id)
    checkEverything(test)
  })

  it("gives nobody a second place by moving a booking to where they were invited by their address", async () => {
    const { test, eventTypeId, book } = await open()
    const later = (await book("Ann", eleven)).events[0]!.id
    await test.api.invite({ eventId: later, people: [{ email: "sam@client.test" }] }, test.as("maya"))
    const move = async (startTime: Date, caller: "sam" | "eve") => {
      const { booking, events } = await test.api.book({ eventTypeId, startTime }, test.as(caller))
      const ref = { bookingId: booking.id, eventId: events[0]!.id }
      return test.api.rescheduleBooking({ ...ref, startTime: eleven }, test.as(caller))
    }
    expect(await refusal(move(ten, "sam"))).toBe("CONFLICT")
    // Nobody has checked that this address is theirs.
    expect((await move(ten, "eve")).events[0]).toMatchObject({ id: later, coming: 2 })
    checkEverything(test)
  })

  it("knows someone's place there when they move what they booked without signing in", async () => {
    const { test, eventTypeId } = await open()
    const { booking, events } = await test.api.book(
      { eventTypeId, startTime: ten, name: "Sam", email: "sam@client.test" },
      guest
    )
    await test.api.book({ eventTypeId, startTime: eleven }, test.as("sam"))
    const move = { bookingId: booking.id, eventId: events[0]!.id, startTime: eleven }
    expect(await refusal(test.api.rescheduleBooking(move, test.as("sam")))).toBe("CONFLICT")
    checkEverything(test)
  })

  it("is for one booking again once a host clears the seats, and whoever is there stays", async () => {
    const { test, eventTypeId, book, seatsAt } = await open()
    const { events } = await book("Ann")
    const eventId = events[0]!.id
    await test.api.updateEventType({ eventTypeId, capacity: null }, test.as("maya"))
    expect(await seatsAt(ten)).toBeUndefined()
    expect(await refusal(book("Bo"))).toBe("TAKEN")
    const { bookings } = await test.api.invite({ eventId, people: [{ email: "bo@client.test" }] }, test.as("maya"))
    expect(bookings).toHaveLength(1)
    const { event } = await test.api.getEvent({ eventId }, test.as("maya"))
    expect(event).toMatchObject({ status: "scheduled", capacity: 3, coming: 1 })
    checkEverything(test)
  })

  it("keeps the length it had when it was first booked", async () => {
    const { test, eventTypeId, book, slots } = await open()
    await book("Ann")
    await test.api.updateEventType({ eventTypeId, durationMinutes: 60, capacity: 5 }, test.as("maya"))
    const slot = (await slots()).find(({ startTime }) => startTime.getTime() === ten.getTime())
    expect(slot).toMatchObject({ endTime: at("2027-01-05T10:30"), seatsLeft: 2 })
    expect((await book("Bo")).events[0]).toMatchObject({ endTime: at("2027-01-05T10:30"), capacity: 3 })
  })

  it("lets a host add someone past the seats, rather than host two at once", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 1 })
    const { events } = await book("Ann")
    const added = await test.api.book(
      { eventTypeId, startTime: ten, person: { name: "Dee" }, allowConflicts: true },
      test.as("maya")
    )
    expect(added.events[0]).toMatchObject({ id: events[0]!.id, coming: 2 })
    checkEverything(test, { all: new Set(), over: new Set(), crowded: new Set([events[0]!.id]) })
  })

  it("lets a host bring in a group that's larger than its seats", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 1 }, { limits: { peoplePerEvent: 3 } })
    const { events } = await book("Ann")
    const maya = test.as("maya")
    const add = async (startTime: Date, attendeeIds: string[], more: object = { allowConflicts: true }) =>
      test.api.book({ eventTypeId, startTime, person: { name: "Dee" }, attendeeIds, ...more }, maya)
    expect(await refusal(add(ten, ["priya"], {}))).toBe("FULL")
    expect(await refusal(add(ten, ["priya", "theo", "ada"]))).toBe("FULL")
    const joined = await add(ten, ["priya"])
    expect(joined.events[0]).toMatchObject({ id: events[0]!.id, coming: 3 })
    // Nothing is there at eleven yet.
    const made = await add(eleven, ["theo"])
    expect(made.events[0]).toMatchObject({ coming: 2, capacity: 1, seatsLeft: 0 })
    expect(await refusal(add(eleven, ["ada", "priya"]))).toBe("FULL")
    const crowded = new Set([events[0]!.id, made.events[0]!.id])
    checkEverything(test, { all: new Set(), over: new Set(), crowded })
  })

  it("waits for a host for each of them, and keeps the time as long as one still waits", async () => {
    const { test, book, seatsAt } = await open({ requiresConfirmation: true, confirmWithin: 60 })
    const ann = await book("Ann")
    vi.setSystemTime(at("2027-01-04T08:30"))
    const bo = await book("Bo")
    expect(bo.events[0]!.id).toBe(ann.events[0]!.id)
    checkEverything(test)
    vi.setSystemTime(at("2027-01-04T09:00"))
    expect(await seatsAt(ten)).toBe(2)
    await test.app.deliverEvents()
    checkEverything(test)
    const { requestId, id: bookingId } = bo.booking
    await test.api.answerRequest({ bookingId, requestId: requestId!, status: "confirmed" }, test.as("maya"))
    checkEverything(test)
    vi.setSystemTime(at("2027-01-04T10:00"))
    expect(await seatsAt(ten)).toBe(2)
    expect((await test.api.getEvent({ eventId: bo.events[0]!.id }, test.as("maya"))).event.status).toBe("scheduled")
    checkEverything(test)
  })

  it("is over when nobody answers any of them in time", async () => {
    const { test, book, seatsAt } = await open({ requiresConfirmation: true, confirmWithin: 60 })
    const ann = await book("Ann")
    await book("Bo")
    vi.setSystemTime(at("2027-01-04T09:00"))
    expect(await seatsAt(ten)).toBe(3)
    const cy = await book("Cy")
    expect(cy.events[0]!.id).not.toBe(ann.events[0]!.id)
    checkEverything(test)
    await test.app.deliverEvents()
    expect(await test.sent("booking.declined")).toHaveLength(2)
    checkEverything(test)
  })

  describe("and one of them moves", () => {
    const move = async (test: TestApp, booked: Booked, startTime: Date, caller: object = guest) =>
      test.api.rescheduleBooking({ ...refOf(booked), startTime }, caller)

    it("alone, when others stay", async () => {
      const { test, book, seatsAt } = await open()
      const [ann, bo] = [await book("Ann"), await book("Bo")]
      await test.forget()
      const moved = await move(test, ann, eleven)
      expect(moved.events).toMatchObject([{ startTime: eleven, title: "Open mat", coming: 1, seatsLeft: 2 }])
      expect(moved.events[0]!.id).not.toBe(ann.events[0]!.id)
      expect(moved.booking).toMatchObject({ id: ann.booking.id, status: "confirmed" })
      expect([await seatsAt(ten), await seatsAt(eleven)]).toEqual([2, 2])
      expect(await test.sent()).toMatchObject([
        { type: "booking.updated", data: { changed: ["startTime", "endTime"] } },
        {
          type: "booking.rescheduled",
          data: {
            booking: { id: ann.booking.id },
            events: [
              {
                id: moved.events[0]!.id,
                previousEventId: ann.events[0]!.id,
                previousStartTime: ten.toISOString(),
                startTime: eleven.toISOString()
              }
            ]
          }
        }
      ])
      checkEverything(test)
      // Sent again after the connection dropped, it's still the same move.
      expect((await move(test, ann, eleven)).events[0]!.id).toBe(moved.events[0]!.id)
      expect(await refusal(move(test, ann, at("2027-01-05T12:00")))).toBe("NOT_FOUND")
      expect((await move(test, bo, eleven)).events[0]).toMatchObject({ id: moved.events[0]!.id, coming: 2 })
      expect(await seatsAt(ten)).toBe(3)
      checkEverything(test)
    })

    it("with the event, when they're the only one", async () => {
      const { test, book } = await open()
      const ann = await book("Ann")
      const moved = await move(test, ann, eleven)
      expect(moved.events[0]).toMatchObject({ id: ann.events[0]!.id, startTime: eleven })
      checkEverything(test)
    })

    it("to where others are, and leaves the old time free", async () => {
      const { test, book, seatsAt } = await open({ capacity: 2 })
      const [ann, bo] = [await book("Ann"), await book("Bo", eleven)]
      expect((await move(test, ann, eleven)).events[0]).toMatchObject({ id: bo.events[0]!.id, coming: 2 })
      expect(await seatsAt(ten)).toBe(2)
      expect((await test.api.getEvent({ eventId: ann.events[0]!.id }, test.as("maya"))).event.status).toBe("cancelled")
      checkEverything(test)
      const cy = await book("Cy")
      expect(await refusal(move(test, cy, eleven))).toBe("FULL")
      checkEverything(test)
    })

    it("and shows the times that others are at", async () => {
      const { test, book, slots } = await open({ capacity: 2 })
      const [ann] = [await book("Ann"), await book("Bo", eleven)]
      const { bookingId, key } = refOf(ann)
      const shown = await slots({ bookingId, key })
      const seats = (time: Date) => shown.find(({ startTime }) => startTime.getTime() === time.getTime())?.seatsLeft
      expect([seats(ten), seats(eleven)]).toEqual([2, 1])
      await book("Cy", eleven)
      const later = await slots({ bookingId, key })
      expect(later.some(({ startTime }) => startTime.getTime() === eleven.getTime())).toBe(false)
      checkEverything(test)
    })

    it("not to a time where they have a place already", async () => {
      const { test, eventTypeId } = await open()
      const book = async (startTime: Date) => test.api.book({ eventTypeId, startTime }, test.as("sam"))
      const [first] = [await book(ten), await book(eleven)]
      expect(await refusal(move(test, first, eleven, test.as("sam")))).toBe("CONFLICT")
    })

    it("and waits for a host again, when the event asks for that", async () => {
      const { test, book } = await open({ requiresConfirmation: true })
      const [ann, bo] = [await book("Ann"), await book("Bo")]
      const answer = { bookingId: ann.booking.id, requestId: ann.booking.requestId!, status: "confirmed" } as const
      await test.api.answerRequest(answer, test.as("maya"))
      const moved = await move(test, ann, eleven)
      expect(moved.booking.status).toBe("pending")
      checkEverything(test)
      // Bo hasn't got a yes, so nobody keeps the old time for good.
      expect((await test.api.getEvent({ eventId: bo.events[0]!.id }, test.as("maya"))).event.coming).toBe(0)
    })

    it("only as the host's to ask for when the time is one person's", async () => {
      const { test, book } = await open()
      const { bookingId, eventId } = refOf(await book("Ann"))
      const ask = test.api.requestReschedule({ bookingId, eventId, answer: "maybe" }, test.as("maya"))
      expect(await refusal(ask)).toBe("CONFLICT")
    })
  })
})

describe("on Cloudflare D1", () => {
  it("finds where two people can move to, among more than a hundred that are nearly full", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { title: "Open mat", capacity: 2 })
    const book = async (startTime: Date, more: object, caller: object) =>
      test.api.book({ eventTypeId, startTime, ...more }, caller)
    const theo = test.as("theo")
    const { booking, events } = await book(ten, { attendeeIds: ["priya"] }, theo)
    const time = { from: at("2027-01-06T00:00"), to: at("2027-01-20T00:00") }
    const { slots } = await test.api.getAvailability({ eventTypeId, ...time }, guest)
    const [first, ...others] = slots.slice(0, 121).map(({ startTime }) => startTime)
    for (const [index, startTime] of others.entries()) {
      await book(startTime, typed(`Person${index}`), guest)
    }
    const limited = limitQueries(test.database)
    const { result } = await limited(async () =>
      test.api.getAvailability({ eventTypeId, bookingId: booking.id, eventId: events[0]!.id, ...time }, theo)
    )
    expect(result.slots.map(({ startTime }) => startTime)).toEqual([
      first,
      ...slots.slice(121).map(({ startTime }) => startTime)
    ])
  })

  it("takes the same few queries for one person in a class as for a thousand", async () => {
    const test = setup({ limits: { peoplePerEvent: 1000 } })
    const { id: eventId } = await openClass(test, { capacity: null })
    const limited = limitQueries(test.database)
    const join1 = async (name: string) => (await limited(async () => join(test, eventId, name))).queries
    const first = await join1("First")
    expect(first).toBeLessThanOrEqual(20)
    const { sqlite } = test.database
    const [places, bookings] = ["%attendee", "%booking"].map(
      (ending) =>
        (
          sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ?`).get(ending) as {
            name: string
          }
        ).name
    ) as [string, string]
    const copy = (table: string, columns: string, values: string) => {
      const names = (sqlite.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[])
        .map(({ name }) => name)
        .filter((name) => !columns.split(",").includes(name))
        .map((name) => `"${name}"`)
        .join(",")
      sqlite.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 997)
        INSERT INTO "${table}" (${columns}, ${names}) SELECT ${values}, ${names} FROM "${table}", n
        WHERE ${table === places ? "role = 'attendee'" : "1"}`)
    }
    copy(bookings, "id,key", "'b' || i, 'k' || i")
    copy(places, "id,bookingId", "'a' || i, 'b' || i")
    expect(await join1("Last")).toBe(first)
    const count = async (call: () => Promise<unknown>) => (await limited(call)).queries
    const maya = test.as("maya")
    expect(await count(async () => test.api.updateEvent({ eventId, startTime: eleven }, maya))).toBeLessThanOrEqual(45)
    expect(await count(async () => test.api.cancelEvent({ eventId }, maya))).toBeLessThanOrEqual(45)
    expect(await count(async () => test.api.updateEvent({ eventId, status: "scheduled" }, maya))).toBeLessThanOrEqual(
      45
    )
    const { event } = await test.api.getEvent({ eventId }, maya)
    expect(event).toMatchObject({ coming: 999, startTime: eleven, status: "scheduled" })
    const told = await test.sent("event.cancelled")
    const people = told.flatMap(({ data }) => (data as { people: { bookingId: string }[] }).people)
    expect(new Set(people.map(({ bookingId }) => bookingId)).size).toBe(999)
    checkEverything(test)
  })
})
