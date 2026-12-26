// People a host asks to come, what they say, who comes along with a booking, and who came.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  at,
  giveHours,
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
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")
const tuesday = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }

type Calls = TestApp["api"]
type NewEvent = Parameters<Calls["createEvent"]>[0]
type Invited = Parameters<Calls["invite"]>[0]["people"]

const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

const nextMoment = () => void vi.setSystemTime(Date.now() + 1)

/** Puts a group event of Maya's on Tuesday at ten, and helps with what's done to it. */
async function openGroupEvent(test: TestApp, settings: Partial<NewEvent> = {}) {
  const maya = test.as("maya")
  const { event } = await test.api.createEvent(
    { title: "Beginner epee", startTime: ten, durationMinutes: 60, ...settings },
    maya
  )
  const eventId = event.id
  const invite = async (people: Invited, comment?: string) => {
    nextMoment()
    const { bookings, alreadyIn } = await test.api.invite({ eventId, people, comment }, maya)
    const { keys } = await test.api.getBookingKeys({ bookingIds: bookings.map(({ id }) => id) })
    return { bookings, alreadyIn, refs: bookings.map(({ id }) => ({ bookingId: id, key: keys[id]! })) }
  }
  const see = async () => (await test.api.getEvent({ eventId }, maya)).event
  const list = async (input: object = {}, caller: object = maya) =>
    test.api.listAttendees({ eventId, ...input }, caller)
  return { eventId, maya, invite, see, list }
}

describe("inviting people", () => {
  it("asks members and anyone with an address, and tells each once", async () => {
    const test = setup()
    const { eventId, invite, see } = await openGroupEvent(test, { capacity: 3 })
    await test.forget()
    const { bookings, alreadyIn, refs } = await invite(
      [{ userId: "priya" }, typed("Ann"), { email: "Bo@Client.test" }],
      "Bring a glove"
    )
    expect(alreadyIn).toEqual([])
    expect(bookings).toMatchObject([
      { status: "invited", userId: "priya", name: "Priya Shah", isInvited: true, invitationComment: "Bring a glove" },
      { status: "invited", userId: null, name: "Ann", email: "ann@client.test", additionalFields: null },
      { status: "invited", name: null, email: "bo@client.test" }
    ])
    expect(await see()).toMatchObject({ coming: 0, seatsLeft: 3 })
    const sent = await test.sent()
    expect(sent.map(({ type }) => type)).toEqual(["attendee.invited", "attendee.invited", "attendee.invited"])
    expect(sent.map(({ data }) => data)).toMatchObject(
      bookings.map(({ id }) => ({
        booking: { id },
        events: [{ id: eventId, status: "invited" }],
        people: [{ bookingId: id, status: "invited", answer: null }],
        comment: "Bring a glove"
      }))
    )
    expect(new Set(refs.map(({ key }) => key)).size).toBe(3)
    await checkEverything(test)
  })

  it("says who was in it already, and doesn't tell them again", async () => {
    const test = setup()
    const { eventId, invite } = await openGroupEvent(test, { isPublic: true, capacity: 5 })
    await test.api.book({ eventId, ...typed("Ann") }, guest)
    await test.api.book({ eventId }, test.as("sam"))
    await invite([{ userId: "priya" }])
    await test.forget()
    const people = [
      { email: "ANN@client.test" },
      { email: "sam@client.test" },
      { userId: "priya" },
      { email: "priya@acme.test" },
      // The host, who's there anyway.
      { userId: "maya" },
      { email: "maya@acme.test" },
      { email: "new@client.test" },
      { email: "new@client.test", name: "Again" }
    ]
    const { bookings, alreadyIn } = await invite(people)
    expect(bookings.map(({ email }) => email)).toEqual(["new@client.test"])
    expect(alreadyIn).toHaveLength(7)
    expect(await test.sent()).toHaveLength(1)
    // Someone who left can be asked again.
    const { refs } = await invite([{ email: "gone@client.test" }])
    await test.api.cancelBooking(refs[0]!, guest)
    expect((await invite([{ email: "gone@client.test" }])).bookings).toHaveLength(1)
    await checkEverything(test)
  })

  it("is only for hosts and managers, of members, and before it starts", async () => {
    const test = setup({ canView: () => true })
    const { eventId, invite } = await openGroupEvent(test)
    const ask = async (people: Invited, caller: object) => refusal(test.api.invite({ eventId, people }, caller))
    const people = [typed("Ann")]
    expect(await ask(people, guest)).toBe("UNAUTHENTICATED")
    expect(await ask(people, test.as("theo"))).toBe("FORBIDDEN")
    expect(await ask([{ userId: "gus" }], test.as("maya"))).toBe("INVALID_INPUT")
    expect(await ask([], test.as("maya"))).toBe("INVALID_INPUT")
    expect(await ask([{ email: "not an address" }], test.as("maya"))).toBe("INVALID_INPUT")
    // Without an organization, nobody can look up an account.
    const { event } = await test.api.createEvent({ title: "Class", startTime: ten }, test.as("hal"))
    const halAsks = async (one: Invited, caller: object) => test.api.invite({ eventId: event.id, people: one }, caller)
    expect(await refusal(halAsks([{ userId: "sam" }], test.as("hal")))).toBe("FORBIDDEN")
    expect((await halAsks([{ email: "sam@client.test" }], test.as("hal"))).bookings).toHaveLength(1)
    expect((await halAsks([{ userId: "nina" }], {})).bookings).toMatchObject([{ userId: "nina" }])
    vi.setSystemTime(ten)
    expect(await refusal(invite(people))).toBe("CLOSED")
    vi.setSystemTime(at("2027-01-05T09:00"))
    await test.api.cancelEvent({ eventId }, test.as("maya"))
    expect(await refusal(invite(people))).toBe("CONFLICT")
  })

  it("lets someone who's invited see the event, and nobody else", async () => {
    const test = setup({ canView: () => false })
    const { eventId, invite } = await openGroupEvent(test, { location: "Salle A" })
    const { refs } = await invite([{ userId: "priya" }, { email: "sam@client.test" }, typed("Ann")])
    const see = async (caller: object) => test.api.getEvent({ eventId }, caller)
    const viewer = { role: "attendee", canCancel: true, canReschedule: false, mustAnswer: true }
    expect(await see(test.as("priya"))).toMatchObject({ event: { location: "Salle A" }, viewer })
    expect(await see(test.as("sam"))).toMatchObject({ event: { location: "Salle A" }, viewer })
    // Without an account, someone opens their booking, which has the event.
    const own = await test.api.getBooking(refs[2]!, guest)
    expect(own).toMatchObject({ events: [{ id: eventId, location: "Salle A", status: "invited" }], viewer })
    expect(await refusal(see(test.as("theo")))).toBe("NOT_FOUND")
    // Eve says she has Sam's address, which nobody has checked.
    expect(await refusal(see(test.as("eve")))).toBe("NOT_FOUND")
    expect(await refusal(see(guest))).toBe("UNAUTHENTICATED")
    expect((await test.api.listEvents({ mine: true, ...tuesday }, test.as("priya"))).events).toHaveLength(1)
  })

  it("lets the app's hook change it", async () => {
    const test = setup({
      hooks: { before: { invite: ({ input, event }) => ({ ...input, comment: `${event.title}: ${input.comment}` }) } }
    })
    const { invite } = await openGroupEvent(test)
    expect((await invite([typed("Ann")], "come")).bookings[0]?.invitationComment).toBe("Beginner epee: come")
  })

  it("asks a hundred people within what Cloudflare D1 allows", async () => {
    const test = setup()
    const { eventId, maya } = await openGroupEvent(test)
    const limited = limitQueries(test.database)
    const people = Array.from({ length: 100 }, (_, index) => typed(`Person${index}`))
    // What the messages take comes after the answer, and goes on in the next `deliverEvents` when it's too much.
    let delivery: Promise<unknown> = Promise.resolve()
    const waitUntil = (promise: Promise<unknown>) => void (delivery = promise)
    const { result, queries } = await limited(async () =>
      test.api.invite({ eventId, people, comment: "Bring a glove" }, { ...maya, waitUntil })
    )
    await delivery
    expect(result.bookings).toHaveLength(100)
    expect(queries).toBeLessThanOrEqual(50)
    expect(await test.sent("attendee.invited")).toHaveLength(100)
    const again = await limited(async () => test.api.invite({ eventId, people }, maya))
    expect(again.result.alreadyIn).toHaveLength(100)
    await checkEverything(test)
  })

  it("can be sent again for everyone after some of it failed", async () => {
    const test = setup()
    const { eventId, maya, list } = await openGroupEvent(test)
    const people = Array.from({ length: 100 }, (_, index) => typed(`Person${index}`))
    const groups = [people.slice(0, 40), people.slice(40, 80), people.slice(80)]
    const broken = [...groups[1]!.slice(0, 39), { email: "broken" }]
    const results = await Promise.allSettled(
      [groups[0]!, broken, groups[2]!].map(async (some) => test.api.invite({ eventId, people: some }, maya))
    )
    expect(results.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "fulfilled"])
    expect((await list({ limit: 1 })).counts?.status.invited).toBe(60)
    const { bookings, alreadyIn } = await test.api.invite({ eventId, people }, maya)
    expect([bookings.length, alreadyIn.length]).toEqual([40, 60])
    await checkEverything(test)
  })
})

describe("answering an invitation", () => {
  const open = async (settings: Partial<NewEvent> = {}) => {
    const test = setup() as TestApp
    const opened = await openGroupEvent(test, settings)
    const inviteOne = async (person: Invited[number]) => (await opened.invite([person])).refs[0]!
    const ann = await inviteOne(typed("Ann"))
    const bo = await inviteOne(typed("Bo"))
    const priya = await inviteOne({ userId: "priya" })
    await test.forget()
    const answer = async (
      ref: { bookingId: string; key?: string },
      input: Omit<Parameters<Calls["answerInvitation"]>[0], "bookingId">
    ) => test.api.answerInvitation({ ...ref, ...input }, guest)
    return { test, ...opened, ann, bo, priya, answer }
  }

  it("takes a seat with a yes, and gives it back with a no", async () => {
    const { test, ann, answer, see } = await open({ capacity: 2 })
    const yes = await answer(ann, { answer: "yes", comment: "Ten minutes late" })
    expect(yes.booking.status).toBe("confirmed")
    expect(yes.events).toMatchObject([{ status: "confirmed", answer: "yes", comment: "Ten minutes late", coming: 1 }])
    expect(await see()).toMatchObject({ coming: 1, seatsLeft: 1 })
    await checkEverything(test)
    const no = await answer(ann, { answer: "no" })
    expect(no.booking.status).toBe("invited")
    expect(no.events).toMatchObject([{ status: "invited", answer: "no", comment: null }])
    expect(await see()).toMatchObject({ coming: 0, seatsLeft: 2, status: "scheduled" })
    expect((await test.sent()).map(({ type, data }) => [type, (data as { answer: string }).answer])).toEqual([
      ["attendee.answered", "yes"],
      ["attendee.answered", "no"]
    ])
    await checkEverything(test)
  })

  it("changes nothing when it's sent again", async () => {
    const { test, ann, answer } = await open()
    await answer(ann, { answer: "maybe", comment: "Not sure" })
    await test.forget()
    await answer(ann, { answer: "maybe", comment: "Not sure" })
    expect(await test.sent()).toEqual([])
    await answer(ann, { answer: "maybe", comment: "Still not sure" })
    expect(await test.sent()).toHaveLength(1)
  })

  it("is full for the yes after the last seat", async () => {
    const { test, eventId, ann, bo, answer, see } = await open({ capacity: 1, isPublic: true })
    await answer(ann, { answer: "yes" })
    expect(await refusal(answer(bo, { answer: "yes" }))).toBe("FULL")
    expect((await answer(bo, { answer: "maybe" })).booking.status).toBe("invited")
    await answer(ann, { answer: "no" })
    // Signing up counts as a yes, for whoever was invited.
    const booked = await test.api.book({ eventId }, test.as("priya"))
    expect(booked.booking).toMatchObject({ isInvited: true, status: "confirmed" })
    expect(await see()).toMatchObject({ coming: 1, seatsLeft: 0 })
    await checkEverything(test)
  })

  it("can propose another time, which nothing moves by itself", async () => {
    const { test, eventId, ann, bo, maya, answer, list } = await open()
    const { events } = await answer(ann, { answer: "no", proposedTime: { startTime: eleven } })
    const proposed = { startTime: eleven, endTime: at("2027-01-05T12:00") }
    expect(events[0]).toMatchObject({ startTime: ten, proposedTime: proposed })
    expect((await test.sent("attendee.answered"))[0]?.data).toMatchObject({
      answer: "no",
      proposedTime: { startTime: eleven.toISOString() }
    })
    expect(await refusal(answer(bo, { answer: "yes", proposedTime: { startTime: eleven } }))).toBe("INVALID_INPUT")
    expect(await refusal(answer(bo, { answer: "no", proposedTime: { startTime: at("2027-01-04T07:00") } }))).toBe(
      "INVALID_INPUT"
    )
    await answer(bo, { answer: "yes" })
    nextMoment()
    await test.api.updateEvent({ eventId, startTime: eleven }, maya)
    const { attendees } = await list()
    expect(attendees.map(({ name, answer: said, answeredBefore }) => [name, said, answeredBefore])).toEqual([
      ["Ann", "no", true],
      ["Bo", "yes", true],
      ["Priya Shah", null, false]
    ])
    expect(attendees[0]?.proposedTime).toBeNull()
    // The same answer counts for the new time once it's given again.
    await answer(bo, { answer: "yes" })
    expect((await list()).attendees[1]).toMatchObject({ answer: "yes", answeredBefore: false })
    await checkEverything(test)
  })

  it("is only for whoever was invited, until it starts", async () => {
    const { test, ann, priya, answer, eventId, maya } = await open({ minimumCancellationNotice: 10_000 })
    const say = async (caller: object, key?: string) =>
      refusal(test.api.answerInvitation({ bookingId: ann.bookingId, key, answer: "yes" }, caller))
    expect(await say(guest)).toBe("NOT_FOUND")
    expect(await say(guest, "wrong")).toBe("NOT_FOUND")
    expect(await say(maya)).toBe("FORBIDDEN")
    expect(await say(test.as("priya"))).toBe("NOT_FOUND")
    const own = { bookingId: priya.bookingId, answer: "yes" } as const
    expect((await test.api.answerInvitation(own, test.as("priya"))).booking.status).toBe("confirmed")
    // Whoever signed up is coming. They cancel instead of saying no.
    const booked = await test.api.book({ eventId, person: { name: "Dee" } }, {})
    const other = { bookingId: booked.booking.id, key: booked.key! }
    expect(await refusal(answer(other, { answer: "no" }))).toBe("CONFLICT")
    expect(await refusal(test.api.answerBookingEvent({ ...other, eventId, answer: "no" }, guest))).toBe("INVALID_INPUT")
    vi.setSystemTime(at("2027-01-05T09:59"))
    expect((await answer(ann, { answer: "yes" })).booking.status).toBe("confirmed")
    vi.setSystemTime(ten)
    expect(await refusal(answer(ann, { answer: "no" }))).toBe("CLOSED")
  })

  it("isn't possible in a cancelled event, and counts again when that's back", async () => {
    const { test, eventId, ann, bo, maya, answer, see } = await open()
    await answer(ann, { answer: "yes" })
    await test.api.cancelEvent({ eventId }, maya)
    expect(await refusal(answer(bo, { answer: "yes" }))).toBe("CONFLICT")
    await test.api.updateEvent({ eventId, status: "scheduled" }, maya)
    expect(await see()).toMatchObject({ coming: 1 })
    expect((await answer(bo, { answer: "yes" })).booking.status).toBe("confirmed")
    await checkEverything(test)
  })

  it("doesn't look at what else they have on, and keeps them busy", async () => {
    const { test, eventId, answer, invite } = await open()
    const other = await test.api.createEvent({ title: "Other", startTime: ten }, test.as("theo"))
    const { refs } = await invite([{ userId: "theo" }])
    expect(other.event.startTime).toEqual(ten)
    expect((await answer(refs[0]!, { answer: "yes" })).booking.status).toBe("confirmed")
    // Priya has said nothing, so she's free.
    const free = async (userId: string) =>
      (await test.api.getAvailability({ userIds: [userId], from: ten, to: eleven }, test.as("maya"))).slots.length
    expect(await free("priya")).toBe(1)
    await test.api.book({ eventId }, test.as("priya"))
    expect(await free("priya")).toBe(0)
    await checkEverything(test)
  })
})

describe("people who come along with a booking", () => {
  const open = async (settings: object = {}) => {
    const test = await setupTeam()
    await giveHours(test, ["priya", "theo"])
    const eventTypeId = await openTeam(test, hostedBy("ann"), settings)
    const book = async (attendeeIds: string[], more: object = {}) =>
      test.api.book({ eventTypeId, startTime: ten, attendeeIds, ...more }, test.as("maya"))
    const isOpen = async (attendeeIds: string[], time = ten) =>
      (await test.api.getAvailability({ eventTypeId, ...tuesday, attendeeIds }, test.as("maya"))).slots.some(
        ({ startTime }) => startTime.getTime() === time.getTime()
      )
    return { test, eventTypeId, book, isOpen }
  }

  it("get a booking each, when they're all free", async () => {
    const { test, eventTypeId, book, isOpen } = await open()
    await test.api.createEvent({ title: "Class", startTime: ten, durationMinutes: 60 }, test.as("theo"))
    expect(await isOpen(["priya"])).toBe(true)
    expect(await isOpen(["priya", "theo"])).toBe(false)
    expect(await isOpen(["priya", "theo"], eleven)).toBe(true)
    expect(await refusal(book(["priya", "theo"]))).toBe("TAKEN")
    await test.forget()
    const { booking, events } = await book(["priya"])
    expect(events[0]).toMatchObject({ coming: 2, seatsLeft: 0 })
    const { attendees } = await test.api.listAttendees({ eventId: events[0]!.id }, test.as("ann"))
    expect([...attendees].sort((a, b) => (a.userId! < b.userId! ? -1 : 1))).toMatchObject([
      { userId: "maya", bookingId: booking.id, isInvited: false, answer: "yes", status: "confirmed" },
      { userId: "priya", isInvited: true, answer: "yes", status: "confirmed" }
    ])
    // Everyone hears it from the one message.
    expect(await test.sent()).toMatchObject([
      { type: "booking.confirmed", data: { people: [{ userId: "maya" }, { userId: "priya" }] } }
    ])
    expect(await isOpen(["priya"])).toBe(false)
    expect(await refusal(test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest))).toBe("TAKEN")
    await checkEverything(test)
  })

  it("fit in the seats of the event that's there, also when its event type has fewer now", async () => {
    const { test, eventTypeId, book, isOpen } = await open({ capacity: 3 })
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    await test.api.updateEventType({ eventTypeId, capacity: 1 })
    expect(await isOpen(["priya"])).toBe(true)
    expect(await isOpen(["priya"], eleven)).toBe(false)
    expect(await refusal(book(["priya"], { startTime: eleven }))).toBe("FULL")
    const { events } = await book(["priya"])
    expect(events[0]).toMatchObject({ coming: 3, seatsLeft: 0 })
    await checkEverything(test)
  })

  it("have to be free for all of an event that a host made longer", async () => {
    const { test, book, isOpen } = await open({ capacity: 4 })
    const { events } = await book([])
    const eventId = events[0]!.id
    await test.api.updateEvent({ eventId, durationMinutes: 90 }, test.as("ann"))
    // Theo has something on in its last half hour.
    await test.api.createEvent({ title: "Class", startTime: eleven, durationMinutes: 30 }, test.as("theo"))
    const join = async (userId: string) =>
      test.api.book({ eventTypeId: events[0]!.eventTypeId!, startTime: ten, attendeeIds: [userId] }, test.as("ada"))
    expect(await isOpen(["theo"])).toBe(false)
    expect(await refusal(join("theo"))).toBe("TAKEN")
    // Asked about only the moment it starts, all of it still counts.
    const { eventTypeId } = events[0]!
    const { slots } = await test.api.getAvailability(
      { eventTypeId: eventTypeId!, from: ten, to: new Date(ten.getTime() + 1), attendeeIds: ["priya"] },
      test.as("maya")
    )
    expect(slots).toMatchObject([{ startTime: ten, endTime: at("2027-01-05T11:30") }])
    expect((await join("priya")).events[0]).toMatchObject({ id: eventId, coming: 3 })
    await checkEverything(test)
  })

  it("can say no, and go with the event when it moves or ends", async () => {
    const { test, book } = await open()
    const { booking, events } = await book(["priya", "theo"])
    const eventId = events[0]!.id
    const { attendees } = await test.api.listAttendees({ eventId }, test.as("ann"))
    const priya = attendees.find(({ userId }) => userId === "priya")!
    await test.api.answerInvitation({ bookingId: priya.bookingId!, answer: "no" }, test.as("priya"))
    await checkEverything(test)
    const move = { bookingId: booking.id, eventId, startTime: eleven }
    const moved = await test.api.rescheduleBooking(move, test.as("maya"))
    expect(moved.events[0]).toMatchObject({ id: eventId, startTime: eleven, coming: 2 })
    await checkEverything(test)
    await test.forget()
    await test.api.cancelBooking({ bookingId: booking.id }, test.as("maya"))
    expect((await test.api.getEvent({ eventId }, test.as("ann"))).event.status).toBe("cancelled")
    expect(await test.sent()).toMatchObject([
      { type: "booking.cancelled", data: { people: [{ userId: "maya" }, {}, {}] } }
    ])
    await checkEverything(test)
  })

  it("take a seat each where there are seats", async () => {
    const { test, eventTypeId, book, isOpen } = await open({ capacity: 3 })
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    expect(await isOpen(["priya"])).toBe(true)
    expect(await isOpen(["priya", "theo"])).toBe(false)
    expect(await refusal(book(["priya", "theo"]))).toBe("FULL")
    expect((await book(["priya"])).events[0]).toMatchObject({ coming: 3, seatsLeft: 0 })
    await checkEverything(test)
  })

  it("wait with the booking for a host, and hear the answer", async () => {
    const { test, book, isOpen } = await open({ requiresConfirmation: true })
    const { booking, events } = await book(["priya"])
    expect(booking.status).toBe("pending")
    expect(await isOpen(["priya"])).toBe(false)
    await checkEverything(test)
    const answer = { bookingId: booking.id, requestId: booking.requestId! }
    await test.api.answerRequest({ ...answer, status: "declined" }, test.as("ann"))
    expect(await isOpen(["priya"])).toBe(true)
    expect((await test.api.getEvent({ eventId: events[0]!.id }, test.as("ann"))).event.status).toBe("cancelled")
    await checkEverything(test)
  })

  it("hear once that nobody answered in time, also when someone else has the time by then", async () => {
    const { test, eventTypeId, book } = await open({ requiresConfirmation: true, confirmWithin: 90, capacity: 5 })
    const { booking, events } = await book(["priya"])
    const asTheo = test.api.book({ eventTypeId, startTime: ten }, test.as("theo"))
    expect((await asTheo).events[0]!.id).toBe(events[0]!.id)
    await test.forget()
    vi.setSystemTime(Date.now() + 91 * 60_000)
    // It's over, and the next booking of that time ends it before its own timer does.
    const next = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    expect(next.events[0]!.id).not.toBe(events[0]!.id)
    const declined = (await test.sent("booking.declined")).map(({ data }) => data as { people: { userId: string }[] })
    // Each request has a message of its own, and whoever came along is in one of them.
    expect(declined).toHaveLength(2)
    const told = declined.flatMap(({ people }) => people.map(({ userId }) => userId))
    expect(told.sort()).toEqual(["maya", "priya", "theo"])
    expect((await test.api.getBooking({ bookingId: booking.id }, test.as("maya"))).booking.status).toBe("declined")
    await checkEverything(test)
  })

  it("are only for colleagues to name, and have to be members", async () => {
    const { test, eventTypeId, book } = await open()
    const attendeeIds = ["priya"]
    const asSam = test.api.book({ eventTypeId, startTime: ten, attendeeIds }, test.as("sam"))
    expect(await refusal(asSam)).toBe("FORBIDDEN")
    expect(await refusal(test.api.getAvailability({ eventTypeId, ...tuesday, attendeeIds }, guest))).toBe(
      "UNAUTHENTICATED"
    )
    expect(await refusal(book(["gus"]))).toBe("INVALID_INPUT")
  })

  it("take the place they were invited to before", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 4 })
    await book([])
    const { events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const eventId = events[0]!.id
    const { bookings } = await test.api.invite({ eventId, people: [{ userId: "priya" }] }, test.as("ann"))
    // Theo books the same time, and names someone who hadn't answered yet.
    const input = { eventTypeId, startTime: ten, attendeeIds: ["priya"] }
    expect((await test.api.book(input, test.as("theo"))).events[0]).toMatchObject({ id: eventId, coming: 4 })
    const { attendees } = await test.api.listAttendees({ eventId }, test.as("ann"))
    expect(attendees.filter(({ userId }) => userId === "priya")).toMatchObject([
      { bookingId: bookings[0]!.id, isInvited: true, status: "confirmed", answer: "yes" }
    ])
    await checkEverything(test)
  })

  it("take the place they were invited to by their address", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 4 })
    const { events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const eventId = events[0]!.id
    const people = [{ email: "priya@acme.test" }]
    const { bookings } = await test.api.invite({ eventId, people }, test.as("ann"))
    expect((await book(["priya"])).events[0]).toMatchObject({ id: eventId, coming: 3, seatsLeft: 1 })
    // Sent again, they're both there already.
    expect((await book(["priya"])).events[0]).toMatchObject({ id: eventId, coming: 3 })
    const { attendees } = await test.api.listAttendees({ eventId }, test.as("ann"))
    expect(attendees.filter(({ email }) => email === "priya@acme.test")).toMatchObject([
      { bookingId: bookings[0]!.id, status: "confirmed", answer: "yes" }
    ])
    await checkEverything(test)
  })

  it("get a place of their own when nobody has checked that they have the address of who was invited", async () => {
    const people = [{ id: "zoe", name: "Zoe", email: "sam@client.test", orgId: "acme", roles: ["teacher"] }]
    const test = await setupTeam(undefined, {}, { people })
    const eventTypeId = await openTeam(test, hostedBy("ann"), { capacity: 5 })
    const { events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const eventId = events[0]!.id
    const sams = await test.api.invite({ eventId, people: [{ email: "sam@client.test" }] }, test.as("ann"))
    await test.api.book({ eventTypeId, startTime: ten, attendeeIds: ["zoe"] }, test.as("maya"))
    const { attendees } = await test.api.listAttendees({ eventId }, test.as("ann"))
    expect(attendees.find(({ userId }) => userId === "zoe")).toMatchObject({ status: "confirmed" })
    expect(attendees.find(({ bookingId }) => bookingId === sams.bookings[0]!.id)).toMatchObject({
      status: "invited",
      answer: null
    })
    // The same when a host books for them.
    const more = { eventId, person: { userId: "zoe" } }
    expect((await test.api.book(more, test.as("ada"))).booking).toMatchObject({ userId: "zoe" })
    await checkEverything(test)
  })

  it("aren't left out in silence when whoever books has a place then already", async () => {
    const { test, book } = await open({ capacity: 4 })
    const first = await book([])
    expect(await refusal(book(["priya"]))).toBe("CONFLICT")
    const eventId = first.events[0]!.id
    const { bookings } = await test.api.invite({ eventId, people: [{ userId: "priya" }] }, test.as("ann"))
    await test.forget()
    const again = await book(["priya"])
    expect(again.booking.id).toBe(first.booking.id)
    expect(again.events[0]).toMatchObject({ coming: 2, seatsLeft: 2 })
    // Naming them is their yes, as it is in a new booking.
    const { attendees } = await test.api.listAttendees({ eventId }, test.as("ann"))
    expect(attendees.find(({ userId }) => userId === "priya")).toMatchObject({ status: "confirmed", answer: "yes" })
    expect(await test.sent("booking.confirmed")).toMatchObject([
      { data: { booking: { id: bookings[0]!.id }, events: [{ id: eventId, previousStatus: "invited" }] } }
    ])
    await checkEverything(test)
  })

  it("can be who hosts it, which takes no seat", async () => {
    const test = await setupTeam()
    const eventTypeId = await openTeam(test, hostedBy("ann"), { capacity: 3 })
    const first = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const maya = test.as("maya")
    const seatsWith = async (attendeeIds: string[]) => {
      const asked = { eventTypeId, attendeeIds, from: ten, to: new Date(ten.getTime() + 1) }
      return (await test.api.getAvailability(asked, maya)).slots.map(({ seatsLeft }) => seatsLeft)
    }
    expect(await seatsWith(["ann", "ben"])).toEqual([2])
    expect(await seatsWith(["ann", "ben", "cat"])).toEqual([])
    const book = async (attendeeIds: string[]) => test.api.book({ eventTypeId, startTime: ten, attendeeIds }, maya)
    expect(await refusal(book(["ann", "ben", "cat"]))).toBe("FULL")
    const { events } = await book(["ann", "ben"])
    expect(events).toMatchObject([{ id: first.events[0]!.id, coming: 3, hosts: [{ userId: "ann" }] }])
    const { attendees } = await test.api.listAttendees({ eventId: events[0]!.id }, test.as("ann"))
    expect(attendees.map(({ userId }) => userId).sort()).toEqual(["ben", "maya", null])
    await checkEverything(test)
  })

  it("can be the host of a new one too, when that's who always hosts it", async () => {
    const test = await setupTeam()
    const maya = test.as("maya")
    const alone = await openTeam(test, hostedBy("ann"), { capacity: 1 })
    const turns = await openTeam(test, hostedBy("ann", "ben"), { capacity: 1, availabilityMethod: "maxAvailability" })
    const input = { attendeeIds: ["ann"], from: ten, to: new Date(ten.getTime() + 1) }
    const seats = async (more: object, as = maya) =>
      (await test.api.getAvailability({ eventTypeId: turns, ...input, ...more }, as)).slots.length
    expect([await seats({ eventTypeId: alone }), await seats({})]).toEqual([1, 0])
    expect(await seats({ hostId: "ann" }, test.as("ada"))).toBe(1)
    const asked = { startTime: ten, attendeeIds: ["ann"] }
    expect(await refusal(test.api.book({ eventTypeId: turns, ...asked }, maya))).toBe("FULL")
    const { events } = await test.api.book({ eventTypeId: alone, ...asked }, maya)
    expect(events).toMatchObject([{ hosts: [{ userId: "ann" }], coming: 1, seatsLeft: 0 }])
    await checkEverything(test)
  })

  it("go to the one they host, of two at the same time", async () => {
    const test = await setupTeam()
    const eventTypeId = await openTeam(test, hostedBy("ann", "ben"), {
      capacity: 1,
      availabilityMethod: "maxAvailability"
    })
    const ada = test.as("ada")
    const made: string[] = []
    for (const hostId of ["ann", "ben"]) {
      const { events } = await test.api.book({ eventTypeId, startTime: ten, hostId, ...visitor }, ada)
      made.push(events[0]!.id)
    }
    await Promise.all(made.map(async (eventId) => test.api.updateEvent({ eventId, capacity: 3 }, ada)))
    const asked = { eventTypeId, attendeeIds: ["ben"], from: ten, to: new Date(ten.getTime() + 1) }
    const { slots } = await test.api.getAvailability(asked, test.as("maya"))
    expect(slots).toMatchObject([{ seatsLeft: 2 }])
    const booked = await test.api.book({ eventTypeId, startTime: ten, attendeeIds: ["ben"] }, test.as("maya"))
    expect(booked.events).toMatchObject([{ id: made[1], coming: 2 }])
    await checkEverything(test)
  })

  it("go along to where someone was invited by an address that they say is theirs too", async () => {
    const people = [{ id: "zoe", name: "Zoe", email: "sam@client.test", orgId: "acme", roles: ["teacher"] }]
    const test = await setupTeam(undefined, {}, { people })
    const eventTypeId = await openTeam(test, hostedBy("ann"), { capacity: 5 })
    const later = await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    const eventId = later.events[0]!.id
    const sam = { email: "sam@client.test" }
    const { bookings } = await test.api.invite({ eventId, people: [sam] }, test.as("ann"))
    const asked = { eventTypeId, startTime: ten, attendeeIds: ["zoe"] }
    const { booking, events } = await test.api.book(asked, test.as("maya"))
    const move = { bookingId: booking.id, eventId: events[0]!.id, startTime: eleven }
    expect((await test.api.rescheduleBooking(move, test.as("maya"))).events[0]).toMatchObject({
      id: eventId,
      coming: 3
    })
    const { attendees } = await test.api.listAttendees({ eventId }, test.as("ann"))
    expect(attendees.find(({ userId }) => userId === "zoe")).toMatchObject({ status: "confirmed" })
    // Each of them can be invited too, whoever is there with that address.
    const again = await test.api.invite({ eventId, people: [sam, { userId: "zoe" }] }, test.as("ann"))
    expect(again).toMatchObject({ bookings: [], alreadyIn: [sam, { userId: "zoe" }] })
    await test.api.cancelBooking({ bookingId: bookings[0]!.id }, test.as("ann"))
    const back = await test.api.invite({ eventId, people: [sam, { userId: "zoe" }] }, test.as("ann"))
    expect(back).toMatchObject({ bookings: [sam], alreadyIn: [{ userId: "zoe" }] })
    await checkEverything(test)
  })

  it("keep their place when the booking moves to where they were only invited", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 3 })
    const later = await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    const eventId = later.events[0]!.id
    const { bookings } = await test.api.invite({ eventId, people: [{ userId: "priya" }] }, test.as("ann"))
    const { booking, events } = await book(["priya"])
    const move = { bookingId: booking.id, eventId: events[0]!.id, startTime: eleven }
    // They need a seat there, since an invitation has none.
    await test.api.updateEvent({ eventId, capacity: 2 }, test.as("ann"))
    expect(await refusal(test.api.rescheduleBooking(move, test.as("maya")))).toBe("FULL")
    await test.api.updateEvent({ eventId, capacity: 3 }, test.as("ann"))
    await test.forget()
    const moved = await test.api.rescheduleBooking(move, test.as("maya"))
    expect(moved.events[0]).toMatchObject({ id: eventId, coming: 3, seatsLeft: 0 })
    const { attendees } = await test.api.listAttendees({ eventId, search: "priya" }, test.as("ann"))
    expect(attendees).toMatchObject([{ status: "confirmed", answer: "yes", bookingId: bookings[0]!.id }])
    const [message] = await test.sent("booking.rescheduled")
    const { people } = message!.data as { people: { bookingId: string }[] }
    expect(people.map(({ bookingId }) => bookingId)).toEqual([booking.id, bookings[0]!.id])
    // Their time is held there now.
    const theirs = await test.api.getAvailability({ eventTypeId, ...tuesday, attendeeIds: ["priya"] }, test.as("theo"))
    expect(theirs.slots.some(({ startTime }) => startTime.getTime() === eleven.getTime())).toBe(false)
    await checkEverything(test)
  })

  it("have to be free, and to fit, when they were invited to what someone booked already", async () => {
    const { test, book } = await open({ capacity: 2 })
    const eventId = (await book([])).events[0]!.id
    await test.api.invite({ eventId, people: [{ userId: "priya" }, { userId: "theo" }] }, test.as("ann"))
    await test.api.createEvent({ title: "Class", startTime: ten, durationMinutes: 60 }, test.as("theo"))
    expect(await refusal(book(["theo"]))).toBe("TAKEN")
    await book(["priya"])
    const { bookings } = await test.api.invite({ eventId, people: [{ email: "ben@acme.test" }] }, test.as("ann"))
    expect(await refusal(book(["ben"]))).toBe("FULL")
    expect(bookings).toHaveLength(1)
    await checkEverything(test)
  })

  it("get a new booking when nobody answered what they asked for in time", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 4, requiresConfirmation: true, confirmWithin: 60 })
    const { events } = await test.api.book({ eventTypeId, startTime: ten, person: { name: "Dee" } }, test.as("ann"))
    const eventId = events[0]!.id
    const theirs = await test.api.book({ eventTypeId, startTime: ten }, test.as("priya"))
    expect(theirs.booking.status).toBe("pending")
    const later = new Date(Date.now() + 61 * 60_000)
    vi.setSystemTime(later)
    expect((await book(["priya"])).events[0]).toMatchObject({ id: eventId, coming: 2, seatsLeft: 1 })
    const { attendees } = await test.api.listAttendees({ eventId }, test.as("ann"))
    const place = attendees.find(({ userId }) => userId === "priya")
    expect(place).toMatchObject({ status: "confirmed", isInvited: true })
    expect(place?.bookingId).not.toBe(theirs.booking.id)
    await test.goTo(later)
    const first = await test.api.getBooking({ bookingId: theirs.booking.id }, test.as("priya"))
    expect(first.booking.status).toBe("declined")
    await checkEverything(test)
  })

  it("keep the one place they have where the booking moves to, also when that has one seat left", async () => {
    const { test, eventTypeId, book } = await open({ capacity: 3 })
    const later = await test.api.book({ eventTypeId, startTime: eleven, attendeeIds: ["priya"] }, test.as("theo"))
    const { booking, events } = await book(["priya"])
    const eventId = events[0]!.id
    const asked = { eventTypeId, ...tuesday, bookingId: booking.id, eventId }
    const { slots } = await test.api.getAvailability(asked, test.as("maya"))
    expect(slots).toContainEqual(expect.objectContaining({ startTime: eleven, seatsLeft: 1 }))
    const move = { bookingId: booking.id, eventId, startTime: eleven }
    const moved = await test.api.rescheduleBooking(move, test.as("maya"))
    expect(moved.events[0]).toMatchObject({ id: later.events[0]!.id, coming: 3, seatsLeft: 0 })
    const { attendees } = await test.api.listAttendees({ eventId: later.events[0]!.id }, test.as("ann"))
    expect(attendees.map(({ userId }) => userId).sort()).toEqual(["maya", "priya", "theo"])
    await checkEverything(test)
  })

  it("don't get a second place in what they host", async () => {
    const { test, book, isOpen } = await open()
    expect(await isOpen(["ann"])).toBe(true)
    const { events } = await book(["ann", "priya", "maya"])
    expect(events[0]).toMatchObject({ hosts: [{ userId: "ann" }], coming: 2 })
    const { attendees } = await test.api.listAttendees({ eventId: events[0]!.id }, test.as("ann"))
    expect(attendees.map(({ userId }) => userId).sort()).toEqual(["maya", "priya"])
    await checkEverything(test)
  })
})

describe("the people in an event", () => {
  const open = async (settings: Partial<NewEvent> = {}) => {
    const test = setup() as TestApp
    const opened = await openGroupEvent(test, { isPublic: true, capacity: 10, ...settings })
    const { eventId } = opened
    const refs = []
    for (const name of ["Ann", "Bo", "Cy", "Dee", "Eli"]) {
      nextMoment()
      const { booking, key } = await test.api.book({ eventId, ...typed(name) }, guest)
      refs.push({ bookingId: booking.id, key: key! })
    }
    const invited = [
      ...(await opened.invite([typed("Fay")])).refs,
      ...(await opened.invite([{ email: "gil@client.test" }])).refs
    ]
    await test.api.answerInvitation({ ...invited[0]!, answer: "maybe" }, guest)
    await test.api.cancelBooking(refs[4]!, guest)
    return { test, ...opened, refs, invited }
  }

  it("come a page at a time, with how many there are of each on the first", async () => {
    const { list } = await open()
    const first = await list({ limit: 4 })
    expect(first.attendees.map(({ name }) => name)).toEqual(["Ann", "Bo", "Cy", "Dee"])
    expect(first.attendees[0]).toMatchObject({ email: "ann@client.test", status: "confirmed", answer: "yes" })
    expect(first.counts).toEqual({
      status: { confirmed: 4, pending: 0, offered: 0, waitlisted: 0, invited: 2, declined: 0, cancelled: 1 },
      answer: { yes: 4, no: 0, maybe: 1, none: 1 },
      attended: { true: 0, false: 0, none: 6 }
    })
    const second = await list({ limit: 4, cursor: first.cursor })
    expect(second.attendees.map(({ email }) => email)).toEqual(["fay@client.test", "gil@client.test"])
    expect(second).toMatchObject({ counts: null, cursor: null })
  })

  it("can be found by status, answer or text", async () => {
    const { list } = await open()
    const names = async (input: object) => (await list(input)).attendees.map(({ email }) => email?.split("@")[0])
    expect(await names({ status: "cancelled" })).toEqual(["eli"])
    expect(await names({ status: ["invited", "cancelled"] })).toEqual(["eli", "fay", "gil"])
    expect(await names({ answer: "none" })).toEqual(["gil"])
    expect(await names({ answer: ["maybe", "no"] })).toEqual(["fay"])
    expect(await names({ search: "ANN" })).toEqual(["ann"])
    expect(await names({ search: "gil@" })).toEqual(["gil"])
    expect(await names({ search: "%" })).toEqual([])
    expect(await names({ status: "pending" })).toEqual([])
  })

  it("only see each other when the event says so, and only names", async () => {
    const { test, eventId, refs, invited, maya, list } = await open({ showAttendees: true })
    const seen = await list({ key: refs[0]!.key }, guest)
    expect(seen.counts).toBeNull()
    expect(seen.attendees.map(({ name }) => name)).toEqual(["Ann", "Bo", "Cy", "Dee"])
    expect(seen.attendees[0]).toMatchObject({ email: null, bookingId: null, status: null, answer: null })
    // Someone who was only invited sees them too.
    expect((await list({ key: invited[1]!.key }, guest)).attendees).toHaveLength(4)
    expect(await refusal(list({ key: refs[0]!.key, status: "invited" }, guest))).toBe("FORBIDDEN")
    expect((await list({ key: refs[0]!.key, search: "client.test" }, guest)).attendees).toEqual([])
    expect(await refusal(list({}, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(list({}, test.as("theo")))).toBe("FORBIDDEN")
    // Whoever left doesn't any more.
    expect(await refusal(list({ key: refs[4]!.key }, guest))).toBe("UNAUTHENTICATED")
    await test.api.updateEvent({ eventId, showAttendees: false }, maya)
    expect(await refusal(list({ key: refs[0]!.key }, guest))).toBe("FORBIDDEN")
  })

  it("shows nobody by an address alone to the others", async () => {
    const { list, refs, invited, test } = await open({ showAttendees: true })
    await test.api.answerInvitation({ ...invited[1]!, answer: "yes" }, guest)
    const { attendees } = await list({ key: refs[0]!.key }, guest)
    expect(attendees).toHaveLength(5)
    expect(attendees[4]).toMatchObject({ name: null, email: null })
  })

  it("are all cancelled with the event", async () => {
    const { test, eventId, maya, list } = await open()
    await test.api.cancelEvent({ eventId }, maya)
    expect((await list({ status: "cancelled" })).attendees).toHaveLength(7)
    expect((await list({ status: "confirmed" })).attendees).toEqual([])
    const { attendees: left, counts } = await list()
    expect(left).toEqual([])
    expect(counts?.status).toMatchObject({ confirmed: 0, pending: 0, invited: 0, declined: 0, cancelled: 7 })
  })

  it("have a request that ran out as declined, before that's saved as after", async () => {
    const test = setup()
    const { eventId, invite, list } = await openGroupEvent(test, {
      isPublic: true,
      requiresConfirmation: true,
      confirmWithin: 60
    })
    await test.api.book({ eventId, ...visitor }, guest)
    await invite([typed("Ann")])
    expect((await list({ status: "pending" })).attendees).toHaveLength(1)
    vi.setSystemTime(at("2027-01-04T08:30"))
    await test.api.book({ eventId, ...typed("Bo") }, guest)
    vi.setSystemTime(at("2027-01-04T09:00"))
    const see = async () => {
      const { attendees, counts } = await list({ status: "declined" })
      expect(counts).toMatchObject({
        status: { confirmed: 0, pending: 1, invited: 1, declined: 1 },
        answer: { yes: 1, none: 1 }
      })
      expect(attendees).toMatchObject([{ email: visitor.email, status: "declined", answerBy: null }])
      const names = async (status?: string[]) =>
        (await list({ status })).attendees.map(({ name, status: is }) => [name, is])
      expect(await names()).toEqual([
        ["Ann", "invited"],
        ["Bo", "pending"]
      ])
      expect(await names(["pending", "declined"])).toEqual([
        [visitor.name, "declined"],
        ["Bo", "pending"]
      ])
    }
    await see()
    await test.app.deliverEvents()
    await see()
  })

  it("are declined and cancelled when nobody answers for the whole event, before that's saved as after", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { requiresConfirmation: true, confirmWithin: 60 })
    const booked = { eventTypeId, startTime: ten, attendeeIds: ["priya"] }
    const { events } = await test.api.book(booked, test.as("theo"))
    vi.setSystemTime(at("2027-01-04T09:00"))
    const see = async (status: string[]) =>
      test.api.listAttendees({ eventId: events[0]!.id, status: status as ["declined"] }, test.as("maya"))
    const seeAll = async () => {
      const { attendees, counts } = await see(["declined"])
      expect(attendees).toMatchObject([{ userId: "theo", status: "declined" }])
      expect((await see(["cancelled"])).attendees).toMatchObject([{ userId: "priya", status: "cancelled" }])
      expect((await see(["confirmed", "pending"])).attendees).toEqual([])
      expect(counts?.status).toMatchObject({ confirmed: 0, pending: 0, invited: 0, declined: 1, cancelled: 1 })
    }
    await seeAll()
    await test.app.deliverEvents()
    await seeAll()
  })

  it("can be asked, or ask again, once a request ran out and before that's saved", async () => {
    const test = setup()
    const settings = { isPublic: true, requiresConfirmation: true, confirmWithin: 60 }
    const { eventId, invite, list } = await openGroupEvent(test, settings)
    const sam = test.as("sam")
    await test.api.book({ eventId, ...visitor }, guest)
    await test.api.book({ eventId }, sam)
    expect((await invite([{ email: visitor.email }])).bookings).toEqual([])
    vi.setSystemTime(at("2027-01-04T09:00"))
    expect((await test.api.getEvent({ eventId }, sam)).viewer).toMatchObject({ bookingId: null, canBook: true })
    const { bookings, refs } = await invite([{ email: visitor.email }])
    expect(bookings).toMatchObject([{ status: "invited" }])
    const again = await test.api.book({ eventId }, sam)
    expect(again.booking.status).toBe("pending")
    // The timers of the first two end those, and leave the new ones alone.
    await test.app.deliverEvents()
    expect((await test.api.getBooking(refs[0]!, guest)).booking.status).toBe("invited")
    expect((await test.api.getEvent({ eventId }, sam)).viewer.bookingId).toBe(again.booking.id)
    expect((await list()).counts?.status).toMatchObject({ invited: 1, pending: 1, declined: 2 })
    await checkEverything(test)
  })

  describe("who came", () => {
    it("can't be someone whose request ran out, before that's saved as after", async () => {
      const test = setup()
      const { eventId, invite, list, maya } = await openGroupEvent(test, {
        isPublic: true,
        requiresConfirmation: true,
        confirmWithin: 60
      })
      await test.api.book({ eventId, ...visitor }, guest)
      await invite([typed("Ann")])
      const [asked, ann] = (await list()).attendees.map(({ bookingId }) => bookingId) as [string, string]
      const mark = async (bookingId: string) =>
        test.api.markAttendance({ eventId, attendees: [{ bookingId, attended: true }] }, maya)
      await mark(asked)
      vi.setSystemTime(at("2027-01-04T09:00"))
      expect(await refusal(mark(asked))).toBe("CONFLICT")
      expect((await mark(ann)).attendees).toMatchObject([{ name: "Ann", attended: true }])
      await test.app.deliverEvents()
      expect(await refusal(mark(asked))).toBe("CONFLICT")
    })

    it("is what a host marks, and can take back", async () => {
      const { test, eventId, maya, list, refs } = await open()
      const { attendees } = await list()
      const [ann, bo, cy] = attendees.map(({ bookingId }) => bookingId) as [string, string, string]
      const mark = async (marks: { bookingId: string; attended: boolean | null }[], caller: object = maya) =>
        test.api.markAttendance({ eventId, attendees: marks }, caller)
      // Someone can be at the door early, and nobody has missed it yet.
      vi.setSystemTime(at("2027-01-05T09:50"))
      await test.forget()
      expect((await mark([{ bookingId: ann, attended: true }])).attendees).toMatchObject([
        { bookingId: ann, attended: true }
      ])
      expect(await refusal(mark([{ bookingId: bo, attended: false }]))).toBe("CLOSED")
      vi.setSystemTime(at("2027-01-05T10:15"))
      const marked = await mark([
        { bookingId: bo, attended: false },
        { bookingId: ann, attended: true },
        { bookingId: cy, attended: true }
      ])
      expect(marked.attendees.map(({ bookingId, attended }) => [bookingId, attended])).toEqual([
        [bo, false],
        [ann, true],
        [cy, true]
      ])
      expect(await test.sent("attendance.marked")).toMatchObject([
        { actor: { userId: "maya" }, data: { event: { id: eventId }, attendees: [{ bookingId: ann }] } },
        { data: { attendees: [{ bookingId: bo, attended: false }, { bookingId: cy }] } }
      ])
      expect((await list()).counts?.attended).toEqual({ true: 2, false: 1, none: 3 })
      expect((await list({ attended: false })).attendees).toMatchObject([{ bookingId: bo }])
      expect((await list({ attended: "none" })).attendees).toHaveLength(3)
      // Whoever came sees it on their booking.
      expect((await test.api.getBooking(refs[0]!, guest)).events[0]).toMatchObject({ attended: true })
      await mark([{ bookingId: bo, attended: null }])
      expect((await list({ attended: false })).attendees).toEqual([])
      expect(await refusal(mark([{ bookingId: ann, attended: true }], test.as("theo")))).toBe("FORBIDDEN")
      expect(await refusal(mark([{ bookingId: "nobody", attended: true }]))).toBe("CONFLICT")
      const twice = [true, false].map((attended) => ({ bookingId: ann, attended }))
      expect(await refusal(mark(twice))).toBe("INVALID_INPUT")
      await checkEverything(test)
    })

    it("is only about one date of a booking that has several", async () => {
      const test = setup()
      const maya = test.as("maya")
      const weekly = { title: "Epee", startTime: ten, durationMinutes: 60, timeZone: "UTC" }
      const { seriesId } = await test.api.createEvent({ ...weekly, recurrence: "FREQ=WEEKLY;COUNT=3" }, maya)
      const { booking, events } = await test.api.book({ seriesId: seriesId!, person: typed("Ann") }, maya)
      const [first, second] = events.map(({ id }) => id) as [string, string]
      vi.setSystemTime(at("2027-01-05T10:15"))
      const attendees = [{ bookingId: booking.id, attended: true }]
      await test.api.markAttendance({ eventId: first, attendees }, maya)
      const cameTo = (await test.api.getBooking({ bookingId: booking.id }, maya)).events.map(({ attended }) => attended)
      expect(cameTo).toEqual([true, null, null])
      expect((await test.api.listAttendees({ eventId: second }, maya)).attendees).toMatchObject([{ attended: null }])
      await checkEverything(test)
    })

    it("can be whoever turns up at the front desk, also the next day", async () => {
      const test = setup()
      const { eventId, maya, list } = await openGroupEvent(test, { title: "Open fencing", capacity: 3, isPublic: true })
      const { booking: member } = await test.api.book({ eventId }, test.as("priya"))
      const { booking: byAddress } = await test.api.book({ eventId, ...visitor }, guest)
      const mark = async (bookingId: string) =>
        test.api.markAttendance({ eventId, attendees: [{ bookingId, attended: true }] }, maya)
      const checkIn = async (person: { userId: string } | { name: string }, more: object = {}) => {
        const { booking } = await test.api.book({ eventId, person, ...more }, maya)
        await mark(booking.id)
        return booking.id
      }
      vi.setSystemTime(at("2027-01-05T10:15"))
      await test.forget()
      // A member who said they'd come keeps the booking they have, and isn't told again.
      expect(await checkIn({ userId: "priya" })).toBe(member.id)
      // Nobody checked the address of someone without an account, so the desk looks for them.
      const found = await list({ search: "vic@client" })
      expect(found.attendees).toMatchObject([{ bookingId: byAddress.id }])
      await mark(byAddress.id)
      expect((await test.sent()).map(({ type }) => type)).toEqual(["attendance.marked", "attendance.marked"])
      vi.setSystemTime(at("2027-01-06T09:00"))
      await checkIn({ userId: "theo" })
      // The app can tell that this is about something that's over.
      const [confirmed] = await test.sent("booking.confirmed")
      expect(confirmed?.data).toMatchObject({ events: [{ startTime: ten.toISOString() }] })
      expect(await refusal(checkIn({ name: "Kim" }))).toBe("FULL")
      await checkIn({ name: "Kim" }, { allowConflicts: true })
      const { attendees, counts } = await list({ attended: true })
      expect(attendees.map(({ name }) => name).sort()).toEqual(["Kim", "Priya Shah", "Theo Park", "Vic Visitor"])
      expect(counts?.attended).toEqual({ true: 4, false: 0, none: 0 })
      await checkEverything(test, { all: new Set(), over: new Set(), crowded: new Set([eventId]) })
    })

    it("lets two hosts mark at once, and tells nobody twice", async () => {
      const { test, eventId, maya, list } = await open()
      const { attendees } = await list()
      vi.setSystemTime(at("2027-01-05T10:15"))
      const [half, rest] = [attendees.slice(0, 3), attendees.slice(3)]
      const mark = async (some: typeof half) =>
        test.api.markAttendance(
          { eventId, attendees: some.map(({ bookingId }) => ({ bookingId: bookingId!, attended: true })) },
          maya
        )
      await Promise.all([mark(half), mark(rest)])
      expect((await list()).counts?.attended.true).toBe(6)
      await test.forget()
      await mark(half)
      expect(await test.sent()).toEqual([])
      expect((await test.api.getEvent({ eventId }, maya)).event.updatedAt.getTime()).toBeLessThan(ten.getTime())
    })

    it("goes with the time when the event moves", async () => {
      const { test, eventId, maya, list } = await open()
      const [ann] = (await list()).attendees
      vi.setSystemTime(at("2027-01-05T09:50"))
      await test.api.markAttendance({ eventId, attendees: [{ bookingId: ann!.bookingId!, attended: true }] }, maya)
      await test.api.updateEvent({ eventId, title: "Epee" }, maya)
      expect((await list()).attendees[0]?.attended).toBe(true)
      await test.api.updateEvent({ eventId, startTime: eleven }, maya)
      expect((await list()).attendees[0]?.attended).toBeNull()
      await checkEverything(test)
    })

    it("lets the app's hook refuse it", async () => {
      const hooks = {
        before: {
          markAttendance: () => {
            throw new TypeError("Not today.")
          }
        }
      }
      const test = setup({ hooks })
      const { eventId } = await openForGroupEvent(test)
      const mark = test.api.markAttendance(
        { eventId, attendees: [{ bookingId: "x", attended: true }] },
        test.as("maya")
      )
      expect(await refusal(mark)).toBe("REJECTED_BY_HOOK")
    })
  })
})

const openForGroupEvent = async (test: TestApp) => {
  await openForBooking(test)
  return openGroupEvent(test)
}
