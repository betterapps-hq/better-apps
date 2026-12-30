// Waiting for a place in an event that's full, and getting it.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, guest, limitQueries, openForBooking, refusal, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Update = Omit<Parameters<TestApp["api"]["updateEvent"]>[0], "eventId">
type Booked = Awaited<ReturnType<TestApp["api"]["book"]>>
type Told = {
  booking: { id: string; name: string; status: string; waitlistPosition: number | null }
  events: { id: string; status: string; previousStatus?: string | null; waitlistPosition: number | null }[]
  fromWaitlist?: boolean
  answerBy?: string
  endedBy?: { rule: string | null }
}

type PersonTold = { name: string; previousStatus: string }

const hour = 60 * 60_000
const ten = at("2027-01-05T10:00")
const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })
const refOf = ({ booking, key }: Booked) => ({ bookingId: booking.id, key: key! })

/** A group event of two seats on Tuesday at ten, with a waitlist. */
async function open(
  input: Partial<NewEvent> = {},
  options: Parameters<typeof setup>[0] = {},
  extra: Parameters<typeof setup>[1] = {}
) {
  const test = setup(options, extra) as TestApp
  const maya = test.as("maya")
  const { event, seriesId } = await test.api.createEvent(
    { title: "Epee", startTime: ten, durationMinutes: 60, capacity: 2, isPublic: true, waitlist: {}, ...input },
    maya
  )
  const eventId = event.id
  const join = async (name: string, more: object = {}) =>
    test.api.book({ eventId, ...typed(name), waitlist: true, ...more }, guest)
  await test.forget()
  return {
    test,
    maya,
    eventId,
    seriesId,
    join,
    joinAll: async (...names: string[]) => {
      const all: Booked[] = []
      for (const name of names) {
        all.push(await join(name))
      }
      await test.forget()
      return all
    },
    leave: async (booked: Booked) => test.api.cancelBooking(refOf(booked), guest),
    answer: async (booked: Booked, answer: "yes" | "no" | "maybe", more: object = {}) =>
      test.api.answerInvitation({ ...refOf(booked), answer, ...more }, guest),
    promote: async ({ booking }: Booked, as: object = maya) =>
      test.api.promoteBookingEvent({ bookingId: booking.id, eventId }, as),
    decide: async ({ booking: { id: bookingId } }: Booked, status: "confirmed" | "declined") => {
      const { booking } = await test.api.getBooking({ bookingId }, maya)
      return test.api.answerRequest({ bookingId, requestId: booking.requestId!, status }, maya)
    },
    update: async (more: Update) => test.api.updateEvent({ eventId, ...more }, maya),
    see: async (as: object = maya) => (await test.api.getEvent({ eventId }, as)).event,
    /** What someone has now, and their place on the waitlist. */
    has: async (booked: Booked) => {
      const { events } = await test.api.getBooking(refOf(booked), guest)
      const { status, waitlistPosition } = events[0]!
      return waitlistPosition === null ? status : `${status} ${waitlistPosition}`
    },
    /** Who heard what, in the order it was sent. */
    heard: async () => (await test.sent()).map(({ type, data }) => [type, (data as Told).booking?.name]),
    told: async (type: string) => (await test.sent(type)).map(({ data }) => data as Told)
  }
}

describe("joining a waitlist", () => {
  it("takes a seat while there is one, and waits after that", async () => {
    const { test, join, see, has, told, heard } = await open()
    const [ann, bo] = [await join("Ann"), await join("Bo")]
    expect([ann, bo].map(({ booking }) => booking.status)).toEqual(["confirmed", "confirmed"])
    const cat = await join("Cat")
    expect(cat.booking).toMatchObject({ status: "waitlisted", waitlistPosition: null })
    expect(cat.events).toMatchObject([{ status: "waitlisted", waitlistPosition: 1, answerBy: null }])
    const dan = await join("Dan")
    expect(dan.events).toMatchObject([{ status: "waitlisted", waitlistPosition: 2 }])
    expect(await see()).toMatchObject({ coming: 2, seatsLeft: 0, waitlisted: 2 })
    expect(await has(cat)).toBe("waitlisted 1")
    expect(await heard()).toEqual([
      ["booking.confirmed", "Ann"],
      ["booking.confirmed", "Bo"],
      ["waitlist.joined", "Cat"],
      ["waitlist.joined", "Dan"]
    ])
    const [first] = await told("waitlist.joined")
    expect(first).toMatchObject({ events: [{ status: "waitlisted", waitlistPosition: 1 }] })
    expect(first).not.toHaveProperty("people")
    expect((await told("booking.confirmed")).map(({ fromWaitlist }) => fromWaitlist)).toEqual([false, false])
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("is refused without asking for it, without one, and once it's full or closed", async () => {
    const { test, eventId, joinAll, join, update } = await open({ waitlist: { size: 1 } })
    await joinAll("Ann", "Bo")
    expect(await refusal(join("Cat", { waitlist: false }))).toBe("FULL")
    await join("Cat")
    expect(await refusal(join("Dan"))).toBe("FULL")
    await update({ waitlist: { size: 5 } })
    vi.setSystemTime(at("2027-01-05T09:00"))
    expect(await refusal(join("Dan"))).toBe("CLOSED")
    const other = await test.api.createEvent(
      { title: "Foil", startTime: at("2027-01-06T10:00"), durationMinutes: 60, capacity: 1, isPublic: true },
      test.as("maya")
    )
    expect(other.event.waitlist).toBeNull()
    const book = async (name: string) =>
      test.api.book({ eventId: other.event.id, ...typed(name), waitlist: true }, guest)
    await book("Ann")
    expect(await refusal(book("Bo"))).toBe("FULL")
    expect(eventId).not.toBe(other.event.id)
  })

  it("keeps the booking of someone who's in it, or waiting, already", async () => {
    const { test, eventId, joinAll } = await open({ capacity: 1 })
    await joinAll("Ann")
    const as = test.as("theo")
    const first = await test.api.book({ eventId, waitlist: true }, as)
    const again = await test.api.book({ eventId, waitlist: true }, as)
    expect(again.booking.id).toBe(first.booking.id)
    expect(again.events).toMatchObject([{ status: "waitlisted", waitlistPosition: 1 }])
    expect(await test.sent("waitlist.joined")).toHaveLength(1)
  })

  it("says who can wait, and how many do", async () => {
    const { test, eventId, join, joinAll } = await open()
    const viewer = async (as: object = guest) => (await test.api.getEvent({ eventId }, as)).viewer
    expect(await viewer()).toMatchObject({ canBook: true, canJoinWaitlist: false })
    await joinAll("Ann", "Bo")
    expect(await viewer()).toMatchObject({ canBook: false, canJoinWaitlist: true })
    await test.api.book({ eventId, waitlist: true }, test.as("theo"))
    expect(await viewer(test.as("theo"))).toMatchObject({ canBook: false, canJoinWaitlist: false })
    vi.advanceTimersByTime(1000)
    await join("Cat")
    expect((await test.api.getEvent({ eventId }, guest)).event).toMatchObject({ waitlisted: 2 })
    expect(await refusal(test.api.listAttendees({ eventId, status: "waitlisted" }, guest))).not.toBe("ok")
    const { attendees, counts } = await test.api.listAttendees({ eventId, status: "waitlisted" }, test.as("maya"))
    expect(attendees).toMatchObject([
      { name: "Theo Park", status: "waitlisted", waitlistPosition: 1 },
      { name: "Cat", status: "waitlisted", waitlistPosition: 2 }
    ])
    expect(counts?.status).toMatchObject({ confirmed: 2, waitlisted: 2 })
  })

  it("keeps nobody busy while they wait, also once they get a place that's at the same time", async () => {
    const { test, eventId, joinAll, leave } = await open({ capacity: 1 })
    const [ann] = await joinAll("Ann")
    const theo = test.as("theo")
    await test.api.book({ eventId, waitlist: true }, theo)
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: ten, name: "Zed", email: "zed@client.test" }, guest).catch(() => null)
    await leave(ann!)
    const { bookings } = await test.api.listBookings({}, theo)
    expect(bookings).toMatchObject([{ booking: { status: "confirmed" } }])
    await checkEverything(test, undefined, { isPassedOn: true })
  })
})

describe("a place that comes free", () => {
  it("goes to whoever came first, in the change that set it free", async () => {
    const { test, joinAll, leave, has, see, heard, told } = await open()
    const [ann, bo, cat, dan] = await joinAll("Ann", "Bo", "Cat", "Dan")
    await leave(ann!)
    expect(await has(cat!)).toBe("confirmed")
    expect(await has(dan!)).toBe("waitlisted 1")
    expect(await see()).toMatchObject({ coming: 2, seatsLeft: 0, waitlisted: 1 })
    expect(await heard()).toEqual([
      ["booking.cancelled", "Ann"],
      ["booking.confirmed", "Cat"]
    ])
    expect(await told("booking.confirmed")).toMatchObject([
      { fromWaitlist: true, events: [{ status: "confirmed", previousStatus: "waitlisted" }] }
    ])
    const [message] = await test.sent("booking.confirmed")
    expect(message!.actor ?? null).toBeNull()
    await leave(bo!)
    await leave(dan!)
    expect(await see()).toMatchObject({ coming: 1, seatsLeft: 1, waitlisted: 0 })
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("isn't for anyone who comes later, while someone waits", async () => {
    const { test, join, joinAll, update, has, see } = await open({ capacity: 1 })
    const [, bo] = await joinAll("Ann", "Bo", "Cat")
    await update({ capacity: 2 })
    expect(await has(bo!)).toBe("confirmed")
    expect(await refusal(join("Dan", { waitlist: false }))).toBe("FULL")
    await update({ capacity: 5 })
    expect(await see()).toMatchObject({ coming: 3, seatsLeft: 2, waitlisted: 0 })
    expect((await join("Dan")).booking.status).toBe("confirmed")
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("goes to someone who takes a host's yes too, when bookings have to be confirmed", async () => {
    const { test, joinAll, decide, has, heard, told } = await open({ capacity: 1, requiresConfirmation: true })
    const [ann, bo] = await joinAll("Ann", "Bo", "Cat")
    expect(await has(ann!)).toBe("pending")
    await decide(ann!, "declined")
    expect(await has(bo!)).toBe("pending")
    expect(await heard()).toEqual([
      ["booking.declined", "Ann"],
      ["booking.requested", "Bo"]
    ])
    await decide(bo!, "confirmed")
    expect(await told("booking.confirmed")).toMatchObject([{ fromWaitlist: true, booking: { name: "Bo" } }])
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("goes to the next one when a request runs out", async () => {
    const { test, joinAll, has } = await open({ capacity: 1, requiresConfirmation: true, confirmWithin: 60 })
    const [, bo, cat] = await joinAll("Ann", "Bo", "Cat")
    await test.goTo(at("2027-01-04T09:00"))
    expect(await has(bo!)).toBe("pending")
    await test.goTo(at("2027-01-04T10:00"))
    expect(await has(bo!)).toBe("declined")
    expect(await has(cat!)).toBe("pending")
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("goes on when an account is removed", async () => {
    const { test, eventId, joinAll, has } = await open({ capacity: 1 })
    await test.api.book({ eventId }, test.as("theo"))
    const [ann] = await joinAll("Ann")
    await test.api.removeUser({ userId: "theo" })
    await test.app.deliverEvents()
    expect(await has(ann!)).toBe("confirmed")
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("goes on when someone who was invited says no after their yes", async () => {
    const { test, maya, eventId, join, has, forInvited } = await (async () => {
      const all = await open({ capacity: 1 })
      const { bookings } = await all.test.api.invite({ eventId: all.eventId, people: [typed("Ivy")] }, all.maya)
      const id = bookings[0]!.id
      const { keys } = await all.test.api.getBookingKeys({ bookingIds: [id] })
      const forInvited = { bookingId: id, key: keys[id]! }
      return { ...all, forInvited }
    })()
    await test.api.answerInvitation({ ...forInvited, answer: "yes" }, guest)
    const bo = await join("Bo")
    await test.api.answerInvitation({ ...forInvited, answer: "no" }, guest)
    expect(await has(bo)).toBe("confirmed")
    // They can wait for a place again, and are told once there is one.
    expect(await refusal(test.api.answerInvitation({ ...forInvited, answer: "yes" }, guest))).toBe("FULL")
    const again = await test.api.book({ eventId, ...typed("Ivy"), waitlist: true }, guest)
    expect(again.events).toMatchObject([{ status: "waitlisted" }])
    const { alreadyIn } = await test.api.invite({ eventId, people: [typed("Ivy")] }, maya)
    expect(alreadyIn).toHaveLength(1)
    await checkEverything(test, undefined, { isPassedOn: true })
  })
})

describe("a place that has to be confirmed", () => {
  const asking = { capacity: 1, waitlist: { mustConfirm: true } }

  it("is held for ten minutes, and theirs once they say yes", async () => {
    const { test, joinAll, leave, answer, has, see, heard, told, join } = await open(asking)
    const [ann, bo] = await joinAll("Ann", "Bo", "Cat")
    await leave(ann!)
    expect(await has(bo!)).toBe("offered")
    expect(await see()).toMatchObject({ coming: 0, seatsLeft: 0, waitlisted: 1 })
    expect(await told("waitlist.offered")).toMatchObject([
      { booking: { name: "Bo" }, events: [{ status: "offered" }], answerBy: "2027-01-04T08:10:00.000Z" }
    ])
    expect(await refusal(join("Dan", { waitlist: false }))).toBe("FULL")
    await test.forget()
    const { events } = await answer(bo!, "yes", { comment: "See you there" })
    expect(events).toMatchObject([{ status: "confirmed", answer: "yes", comment: "See you there", answerBy: null }])
    expect(await heard()).toEqual([["booking.confirmed", "Bo"]])
    expect(await told("booking.confirmed")).toMatchObject([
      { fromWaitlist: true, events: [{ previousStatus: "offered" }] }
    ])
    await test.goTo(at("2027-01-04T08:30"))
    expect(await has(bo!)).toBe("confirmed")
    expect(await test.sent("waitlist.expired")).toEqual([])
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("goes to the next one after a no, and when nobody answers", async () => {
    const { test, joinAll, leave, answer, has, heard, told } = await open(asking)
    const [ann, bo, cat, dan] = await joinAll("Ann", "Bo", "Cat", "Dan")
    await leave(ann!)
    await test.forget()
    await answer(bo!, "no", { comment: "Got the flu" })
    expect(await has(bo!)).toBe("cancelled")
    expect(await has(cat!)).toBe("offered")
    expect(await heard()).toEqual([
      ["booking.cancelled", "Bo"],
      ["waitlist.offered", "Cat"]
    ])
    expect((await test.sent("booking.cancelled"))[0]!.data).toMatchObject({ reason: "Got the flu" })
    await test.forget()
    await test.goTo(at("2027-01-04T08:10"))
    expect(await has(cat!)).toBe("cancelled")
    expect(await has(dan!)).toBe("offered")
    expect(await heard()).toEqual([
      ["waitlist.expired", "Cat"],
      ["waitlist.offered", "Dan"]
    ])
    expect(await told("waitlist.expired")).toMatchObject([
      { events: [{ status: "cancelled", endedBy: { type: "system", rule: "notConfirmed" } }] }
    ])
    expect(await refusal(answer(cat!, "yes"))).toBe("CLOSED")
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("shows as over at once, before its timer runs", async () => {
    const { test, joinAll, leave, answer, has, see } = await open(asking)
    const [ann, bo, cat] = await joinAll("Ann", "Bo", "Cat")
    await leave(ann!)
    vi.setSystemTime(at("2027-01-04T08:10"))
    expect(await has(bo!)).toBe("cancelled")
    expect(await refusal(answer(bo!, "yes"))).toBe("CLOSED")
    // The next one is asked first, so it isn't for anyone else yet.
    expect(await see()).toMatchObject({ seatsLeft: 0, waitlisted: 1 })
    await test.app.deliverEvents()
    expect(await has(cat!)).toBe("offered")
  })

  it("takes only a yes or a no", async () => {
    const { joinAll, leave, answer } = await open(asking)
    const [ann, bo] = await joinAll("Ann", "Bo")
    expect(await refusal(answer(bo!, "yes"))).toBe("CONFLICT")
    await leave(ann!)
    expect(await refusal(answer(bo!, "maybe"))).toBe("INVALID_INPUT")
    const proposedTime = { startTime: at("2027-01-05T12:00") }
    expect(await refusal(answer(bo!, "no", { proposedTime }))).toBe("INVALID_INPUT")
  })

  it("is confirmed by booking again too", async () => {
    const { test, eventId, joinAll, leave } = await open(asking)
    const [ann] = await joinAll("Ann")
    const theo = test.as("theo")
    await test.api.book({ eventId, waitlist: true }, theo)
    await leave(ann!)
    const { events } = await test.api.book({ eventId }, theo)
    expect(events).toMatchObject([{ status: "confirmed" }])
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("becomes a request when a host has to confirm bookings as well", async () => {
    const { test, decide, joinAll, leave, answer, has, heard } = await open({ ...asking, requiresConfirmation: true })
    const [ann, bo] = await joinAll("Ann", "Bo")
    await leave(ann!)
    await test.forget()
    await answer(bo!, "yes")
    expect(await has(bo!)).toBe("pending")
    expect(await heard()).toEqual([["booking.requested", "Bo"]])
    await decide(bo!, "confirmed")
    expect(await has(bo!)).toBe("confirmed")
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("isn't held past the end of the waitlist", async () => {
    const { test, joinAll, leave, told, has } = await open(asking)
    const [ann, bo, cat] = await joinAll("Ann", "Bo", "Cat")
    await test.goTo(at("2027-01-05T08:55"))
    await leave(ann!)
    expect(await told("waitlist.offered")).toMatchObject([{ answerBy: "2027-01-05T09:00:00.000Z" }])
    await test.goTo(at("2027-01-05T09:00"))
    expect(await has(bo!)).toBe("cancelled")
    expect(await has(cat!)).toBe("cancelled")
    expect((await told("waitlist.expired")).map(({ booking, events }) => [booking.name, events[0]])).toMatchObject([
      ["Bo", { endedBy: { type: "system", rule: "waitlistClosed" } }],
      ["Cat", { endedBy: { type: "system", rule: "waitlistClosed" } }]
    ])
    await checkEverything(test, undefined, { isPassedOn: true })
  })
})

describe("the end of a waitlist", () => {
  it("comes an hour before the start, and tells whoever still waits", async () => {
    const { test, joinAll, leave, has, see, told, join } = await open({ capacity: 1 })
    const [ann, bo, cat] = await joinAll("Ann", "Bo", "Cat")
    await test.goTo(at("2027-01-05T09:00"))
    expect(await has(bo!)).toBe("cancelled")
    expect(await told("waitlist.expired")).toMatchObject([
      { booking: { id: bo!.booking.id, status: "cancelled" }, events: [{ status: "cancelled" }] },
      { booking: { id: cat!.booking.id } }
    ])
    await leave(ann!)
    expect(await see()).toMatchObject({ coming: 0, seatsLeft: 1, waitlisted: 0 })
    expect((await join("Dan")).booking.status).toBe("confirmed")
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("comes with the start when it's kept open until then", async () => {
    const { test, joinAll, leave, has } = await open({ capacity: 1, waitlist: { closeBefore: 0 } })
    const [ann, bo] = await joinAll("Ann", "Bo")
    await test.goTo(at("2027-01-05T09:59"))
    await leave(ann!)
    expect(await has(bo!)).toBe("confirmed")
  })

  it("comes when a host turns it off", async () => {
    const { test, joinAll, update, has, told, see } = await open({ capacity: 1 })
    const [, bo] = await joinAll("Ann", "Bo")
    await update({ waitlist: null })
    await test.app.deliverEvents()
    expect(await has(bo!)).toBe("cancelled")
    expect(await told("waitlist.expired")).toMatchObject([
      { events: [{ endedBy: { type: "system", rule: "waitlistClosed" } }] }
    ])
    expect(await see()).toMatchObject({ waitlist: null, waitlisted: 0 })
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("moves with the event", async () => {
    const { test, joinAll, update, leave, has } = await open({ capacity: 1 })
    const [ann, bo] = await joinAll("Ann", "Bo")
    await update({ startTime: at("2027-01-07T10:00") })
    await test.goTo(at("2027-01-06T10:00"))
    expect(await has(bo!)).toBe("waitlisted 1")
    await leave(ann!)
    expect(await has(bo!)).toBe("confirmed")
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("comes at once when the event moves to within the hour", async () => {
    const { test, joinAll, update, has, told } = await open({ capacity: 1 })
    const [, bo] = await joinAll("Ann", "Bo")
    await update({ startTime: at("2027-01-04T08:30") })
    await test.app.deliverEvents()
    expect(await has(bo!)).toBe("cancelled")
    expect(await told("waitlist.expired")).toHaveLength(1)
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("comes with the end of the event, for good", async () => {
    const { test, maya, eventId, joinAll, has, heard } = await open({ capacity: 1 })
    const [ann, bo] = await joinAll("Ann", "Bo")
    await test.api.cancelEvent({ eventId, reason: "Flooded" }, maya)
    expect(await has(bo!)).toBe("cancelled")
    expect((await heard()).map(([type]) => type)).toEqual(["event.cancelled"])
    const [cancelled] = (await test.sent("event.cancelled")).map(({ data }) => data as { people: PersonTold[] })
    expect(cancelled!.people.map(({ name, previousStatus }) => `${name} ${previousStatus}`).sort()).toEqual([
      "Ann confirmed",
      "Bo waitlisted"
    ])
    await test.api.updateEvent({ eventId, status: "scheduled" }, maya)
    expect(await has(ann!)).toBe("confirmed")
    expect(await has(bo!)).toBe("cancelled")
    await checkEverything(test, undefined, { isPassedOn: true })
  })
})

describe("a place that's held until a moment ago", () => {
  it("is over when the event moves at that moment, at its new time", async () => {
    const { test, joinAll, leave, update, has } = await open({
      capacity: 1,
      waitlist: { mustConfirm: true, confirmWithin: 10 }
    })
    const [ann, bo] = await joinAll("Ann", "Bo")
    await leave(ann!)
    expect(await has(bo!)).toBe("offered")
    vi.setSystemTime(Date.now() + 11 * 60_000)
    await update({ startTime: at("2027-01-06T10:00") })
    expect(await has(bo!)).toBe("cancelled")
    await checkEverything(test, undefined, { isPassedOn: true })
  })
})

describe("the waitlist of a series that's booked as a whole, while its dates go by", () => {
  /** A series of one seat on three Tuesdays, which people can still get into after its first date. */
  const underWay = {
    recurrence: "FREQ=WEEKLY;COUNT=3",
    bookedAsWhole: true,
    capacity: 1,
    closesAt: at("2027-01-18T10:00")
  }
  const held = { ...underWay, waitlist: { mustConfirm: true, confirmWithin: 24 * 60 } }

  async function openSeries(input: Partial<NewEvent>) {
    const opened = await open(input)
    const { test, maya } = opened
    const seriesId = opened.seriesId!
    const join = async (name: string) => test.api.book({ seriesId, ...typed(name), waitlist: true }, guest)
    return {
      ...opened,
      seriesId,
      join,
      /** What someone has in the series, and on each date. */
      all: async (booked: Booked) => {
        const { booking, events } = await test.api.getBooking(refOf(booked), guest)
        return [booking.status, ...events.map(({ status }) => status)]
      },
      seats: async () => (await test.api.getSeries({ seriesId }, maya)).series
    }
  }

  /** Someone has a place held for them from the evening before the first date until the evening after it. */
  async function holdAcrossStart(input: Partial<NewEvent> = {}) {
    const opened = await openSeries({ ...held, ...input })
    const [ann, bo, cat] = [await opened.join("Ann"), await opened.join("Bo"), await opened.join("Cat")]
    await opened.test.goTo(at("2027-01-04T20:00"))
    await opened.leave(ann)
    expect(await opened.all(bo)).toEqual(["offered", "offered", "offered", "offered"])
    await opened.test.goTo(at("2027-01-05T12:00"))
    await opened.test.forget()
    return { ...opened, bo, cat }
  }

  it("keeps a place that someone took after the first date, once the time to take it is over", async () => {
    const { test, answer, all, seats, bo, cat } = await holdAcrossStart()
    await answer(bo, "yes")
    expect(await all(bo)).toEqual(["confirmed", "cancelled", "confirmed", "confirmed"])
    expect((await test.sent("booking.confirmed"))[0]!.data).toMatchObject({ events: [{}, {}] })
    await test.forget()
    await test.goTo(at("2027-01-06T12:00"))
    expect(await all(bo)).toEqual(["confirmed", "cancelled", "confirmed", "confirmed"])
    expect(await all(cat)).toEqual(["waitlisted", "waitlisted", "waitlisted", "waitlisted"])
    expect(await seats()).toMatchObject({ seatsLeft: 0, waitlisted: 1 })
    expect(await test.sent()).toEqual([])
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("tells someone who gave up their place after the first date only once", async () => {
    const { test, answer, all, heard, bo, cat } = await holdAcrossStart()
    await answer(bo, "no")
    expect(await all(bo)).toEqual(["cancelled", "cancelled", "cancelled", "cancelled"])
    expect(await all(cat)).toEqual(["offered", "cancelled", "offered", "offered"])
    await test.goTo(at("2027-01-06T10:00"))
    expect(await heard()).toEqual([
      ["booking.cancelled", "Bo"],
      ["waitlist.offered", "Cat"]
    ])
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("lets a host turn someone down after a date they asked for has started", async () => {
    const { test, maya, seriesId, join, all, decide } = await openSeries({ ...underWay, requiresConfirmation: true })
    const ann = await join("Ann")
    // The series moves to an evening earlier, and the time to answer stays as it was.
    await test.api.updateSeries({ seriesId, startTime: at("2027-01-04T20:00") }, maya)
    await test.goTo(at("2027-01-04T22:00"))
    expect(await all(ann)).toEqual(["pending", "pending", "pending", "pending"])
    await decide(ann, "declined")
    expect(await all(ann)).toEqual(["declined", "declined", "declined", "declined"])
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("leaves everyone their place when a date that's over has a reminder afterwards", async () => {
    const { test, answer, all, bo, cat } = await holdAcrossStart({
      reminders: [{ minutesAfterEvent: 3 * 24 * 60, recipient: "attendees" }]
    })
    await answer(bo, "yes")
    await test.forget()
    await test.goTo(at("2027-01-08T12:00"))
    expect(await all(bo)).toEqual(["confirmed", "cancelled", "confirmed", "confirmed"])
    expect(await all(cat)).toEqual(["waitlisted", "waitlisted", "waitlisted", "waitlisted"])
    expect((await test.sent()).map(({ type }) => type)).toEqual(["event.reminder"])
    // Its waitlist closes an hour before `closesAt`, and that's when whoever is still on it hears so.
    await test.goTo(at("2027-01-18T09:00"))
    expect(await all(cat)).toEqual(["cancelled", "cancelled", "cancelled", "cancelled"])
    expect(await all(bo)).toEqual(["confirmed", "cancelled", "confirmed", "confirmed"])
    await checkEverything(test, undefined, { isPassedOn: true })
  })
})

describe("someone who was invited and waits for a place", () => {
  it.each([
    ["an event", {}],
    ["a series as a whole", { recurrence: "FREQ=WEEKLY;COUNT=3", bookedAsWhole: true }]
  ])("keeps waiting for %s when they say yes again, with something else to say", async (_, kind) => {
    const { test, maya, eventId, seriesId } = await open({ capacity: 1, ...kind })
    const isWhole = "bookedAsWhole" in kind
    const target = isWhole ? { seriesId: seriesId! } : { eventId }
    const people = [{ userId: "theo" }]
    const { bookings } = await (isWhole
      ? test.api.inviteToSeries({ seriesId: seriesId!, people }, maya)
      : test.api.invite({ eventId, people }, maya))
    const theo = test.as("theo")
    const bookingId = bookings[0]!.id
    const ann = await test.api.book({ ...target, ...typed("Ann"), waitlist: true }, guest)
    await test.api.book({ ...target, ...typed("Bo"), waitlist: true }, guest)
    const waiting = await test.api.book({ ...target, waitlist: true }, theo)
    expect(waiting.booking.id).toBe(bookingId)
    const say = async (answer: "yes" | "no", comment: string) => {
      const { events } = await test.api.answerInvitation({ bookingId, answer, comment }, theo)
      return events.map((event) => [event.status, event.waitlistPosition, event.answer, event.comment])
    }
    const each = <Item>(item: Item): Item[] => waiting.events.map(() => item)
    expect(await say("yes", "I can also come later")).toEqual(each(["waitlisted", 2, "yes", "I can also come later"]))
    await checkEverything(test, undefined, { isPassedOn: true })
    expect(await say("no", "Never mind")).toEqual(each(["invited", null, "no", "Never mind"]))
    await test.api.cancelBooking(refOf(ann), guest)
    await checkEverything(test, undefined, { isPassedOn: true })
  })
})

describe("promoting someone", () => {
  it("gives them a place past everyone else, and past the seats", async () => {
    const { test, joinAll, promote, has, see, leave, told, eventId } = await open({
      capacity: 1,
      requiresConfirmation: true,
      waitlist: { mustConfirm: true }
    })
    const [ann, bo, cat] = await joinAll("Ann", "Bo", "Cat")
    const { events } = await promote(cat!)
    expect(events).toMatchObject([{ status: "confirmed" }])
    expect(await told("booking.confirmed")).toMatchObject([{ fromWaitlist: true, booking: { name: "Cat" } }])
    expect(await see()).toMatchObject({ seatsLeft: 0, waitlisted: 1 })
    // There's one more in it than there are seats, so nobody is next until two leave.
    await leave(ann!)
    expect(await has(bo!)).toBe("waitlisted 1")
    await leave(cat!)
    expect(await has(bo!)).toBe("offered")
    await checkEverything(test, { all: new Set(), over: new Set(), crowded: new Set([eventId]) }, { isPassedOn: true })
  })

  it("takes a held place at once, and changes nothing for someone who has theirs", async () => {
    const { test, joinAll, leave, promote, has, heard } = await open({ capacity: 1, waitlist: { mustConfirm: true } })
    const [ann, bo] = await joinAll("Ann", "Bo")
    await leave(ann!)
    await promote(bo!)
    expect(await has(bo!)).toBe("confirmed")
    await test.forget()
    await promote(bo!)
    expect(await heard()).toEqual([])
    expect(await refusal(promote(ann!))).toBe("CONFLICT")
    await checkEverything(test, undefined, { isPassedOn: true })
  })

  it("is for hosts and managers, until the waitlist closes", async () => {
    const { test, joinAll, promote } = await open({ capacity: 1 })
    const [, bo] = await joinAll("Ann", "Bo")
    expect(await refusal(promote(bo!, test.as("theo")))).not.toBe("ok")
    expect(await refusal(test.api.promoteBooking({ bookingId: bo!.booking.id }, guest))).not.toBe("ok")
    vi.setSystemTime(at("2027-01-05T09:00"))
    expect(await refusal(promote(bo!))).toBe("CLOSED")
  })

  it("can be done by booking for them", async () => {
    const { test, maya, eventId, joinAll } = await open({ capacity: 1 })
    await joinAll("Ann")
    const { booking } = await test.api.book({ eventId, waitlist: true }, test.as("theo"))
    const book = async (more: object) => test.api.book({ eventId, person: { userId: "theo" }, ...more }, maya)
    expect((await book({})).events).toMatchObject([{ status: "waitlisted" }])
    const promoted = await book({ allowConflicts: true })
    expect(promoted.booking.id).toBe(booking.id)
    expect(promoted.events).toMatchObject([{ status: "confirmed" }])
  })
})

describe("what people on a waitlist can see", () => {
  it("is the event and their own turn, and where it is and who's coming once they have a place", async () => {
    const { test, maya, eventId, joinAll, leave } = await open({
      capacity: 1,
      showAttendees: true,
      waitlist: { mustConfirm: true },
      location: "12 Hall Lane"
    })
    const [ann] = await joinAll("Ann")
    const theo = test.as("theo")
    const { booking } = await test.api.book({ eventId, waitlist: true }, theo)
    const seen = async () => (await test.api.getEvent({ eventId }, theo)).event
    expect(await seen()).toMatchObject({ title: "Epee", location: null, waitlisted: 1 })
    expect(await refusal(test.api.listAttendees({ eventId }, theo))).toBe("FORBIDDEN")
    expect((await test.api.getBooking({ bookingId: booking.id }, theo)).booking).toMatchObject({ status: "waitlisted" })

    await leave(ann!)
    expect((await seen()).location).toBe("12 Hall Lane")
    const { attendees, counts } = await test.api.listAttendees({ eventId }, theo)
    expect([attendees, counts]).toEqual([[], null])
    await test.api.answerInvitation({ bookingId: booking.id, answer: "yes" }, theo)
    expect((await test.api.listAttendees({ eventId }, theo)).attendees).toMatchObject([
      { name: "Theo Park", email: null }
    ])
    expect((await test.api.listAttendees({ eventId }, maya)).attendees).toMatchObject([{ email: "theo@acme.test" }])
  })

  it("is their own booking, also for someone who isn't in the organization, until they're taken off", async () => {
    for (const kind of ["event", "series by the date", "series as a whole"]) {
      const bookedAsWhole = kind === "series as a whole"
      const { test, eventId, seriesId } = await open({
        capacity: 1,
        ...(kind === "event" ? {} : { recurrence: "FREQ=WEEKLY;COUNT=2", bookedAsWhole })
      })
      const what = seriesId === null ? { eventId } : { seriesId }
      await test.api.book({ ...what, ...typed("Ann") }, guest)
      const sam = test.as("sam")
      const { booking } = await test.api.book({ ...what, waitlist: true }, sam)
      const own = { bookingId: booking.id, role: "attendee", canCancel: true, canJoinWaitlist: false }
      expect(await test.api.getBooking({ bookingId: booking.id }, sam)).toMatchObject({ viewer: own })
      const { viewer } =
        seriesId === null ? await test.api.getEvent({ eventId }, sam) : await test.api.getSeries({ seriesId }, sam)
      expect(viewer).toMatchObject(own)
      expect((await test.api.listBookings({ mine: true }, sam)).bookings).toHaveLength(1)
      await test.api.cancelBooking({ bookingId: booking.id }, sam)
      expect((await test.api.getBooking({ bookingId: booking.id }, sam)).booking.status).toBe("cancelled")
    }
  })

  it("is found in lists by their status", async () => {
    const { test, maya, eventId, joinAll, promote, leave } = await open({
      capacity: 1,
      waitlist: { mustConfirm: true }
    })
    const [ann, ben, cat, dan] = await joinAll("Ann", "Ben", "Cat", "Dan")
    const named = async (status: "confirmed" | "offered" | "waitlisted" | "cancelled") => {
      const { bookings } = await test.api.listBookings({ status }, maya)
      const { attendees } = await test.api.listAttendees({ eventId, status }, maya)
      const names = attendees.map(({ name }) => name).sort()
      expect(bookings.map(({ booking }) => booking.name).sort()).toEqual(names)
      return names
    }
    expect(await named("waitlisted")).toEqual(["Ben", "Cat", "Dan"])
    await leave(ann!)
    expect([await named("offered"), await named("waitlisted")]).toEqual([["Ben"], ["Cat", "Dan"]])
    await promote(dan!)
    expect([await named("confirmed"), await named("waitlisted")]).toEqual([["Dan"], ["Cat"]])
    expect((await test.api.listBookings({ search: "cat" }, maya)).bookings).toMatchObject([
      { booking: { id: cat!.booking.id, status: "waitlisted" } }
    ])
    // Ben didn't confirm in time. That shows before the timer runs.
    vi.setSystemTime(Date.now() + 11 * 60_000)
    expect([await named("offered"), await named("cancelled")]).toEqual([[], ["Ann", "Ben"]])
    expect(ben!.booking.status).toBe("waitlisted")
  })
})

describe("a waitlist that closed a moment ago", () => {
  const justClosed = new Date(ten.getTime() - hour + 1000)

  it.each(["event", "series by the date", "series as a whole", "last date of a series"])(
    "tells people once when the %s is cancelled before its timer ran",
    async (kind) => {
      const isEvent = kind === "event"
      const bookedAsWhole = kind === "series as a whole" || kind === "last date of a series"
      const { test, maya, eventId, seriesId } = await open({
        capacity: 1,
        waitlist: { closeBefore: 60 },
        ...(isEvent ? {} : { recurrence: "FREQ=WEEKLY;COUNT=2", bookedAsWhole })
      })
      const book = async (name: string) =>
        test.api.book(
          { ...(bookedAsWhole ? { seriesId: seriesId! } : { eventId }), ...typed(name), waitlist: true },
          guest
        )
      await book("Ann")
      const { booking } = await book("Ben")
      if (kind === "last date of a series") {
        const { events } = await test.api.listEvents({ seriesId: seriesId! }, maya)
        await test.api.cancelEvent({ eventId: events[1]!.id }, maya)
      }
      await test.forget()
      vi.setSystemTime(justClosed)
      await (isEvent || kind === "last date of a series"
        ? test.api.cancelEvent({ eventId }, maya)
        : test.api.cancelSeries({ seriesId: seriesId! }, maya))
      const about = (await test.sent()).filter(({ data }) => JSON.stringify(data).includes(booking.id))
      expect(about.map(({ type }) => type)).toEqual([
        isEvent || kind === "last date of a series" ? "event.cancelled" : "series.cancelled"
      ])
      const own = await test.api.getBooking({ bookingId: booking.id }, maya)
      expect(own.events[0]).toMatchObject({ status: "cancelled", endedBy: { type: "user", rule: null } })
    }
  )
})

describe.each(["by the date", "as a whole"])("the waitlist of a series booked %s", (kind) => {
  it("takes few queries with 52 dates and 40 people waiting", async () => {
    const most: Record<string, number> = {}
    let isBusy = false
    const note = (name: string, queries: number) => {
      // When someone else changes the series meanwhile, it's worked out again, and that counts too.
      most[name] = Math.max(most[name] ?? 0, isBusy ? queries / 2 : queries)
    }
    let lap = () => 0
    let meanwhile: (() => Promise<unknown>) | null = null
    const { test, maya, seriesId } = await open(
      { timeZone: "UTC", capacity: 1, recurrence: "FREQ=WEEKLY;COUNT=52", bookedAsWhole: kind === "as a whole" },
      {},
      {
        onMessage: async ({ type }) => {
          note(type, lap())
          const work = meanwhile
          meanwhile = null
          isBusy ||= work !== null
          await work?.()
        }
      }
    )
    const ref = { seriesId: seriesId! }
    const counted = limitQueries(test.database)
    lap = counted.lap
    /** Makes a call as one request, and delivers what it sent after it. */
    const call = async <Result>(name: string, work: (more: object) => Promise<Result>): Promise<Result> => {
      let delivery: Promise<unknown> = Promise.resolve()
      const { result, queries } = await counted(async () => {
        const answer = await work({ waitUntil: (promise: Promise<unknown>) => void (delivery = promise) })
        lap()
        return answer
      })
      note(name, queries)
      await delivery
      await counted(async () => test.app.deliverEvents(), Infinity)
      return result
    }
    const book = async (name: string) =>
      call("join", async (more) => test.api.book({ ...ref, waitlist: true, ...typed(name) }, { ...guest, ...more }))
    const see = async () => (await test.api.listEvents({ ...ref, limit: 100 }, maya)).events
    const first = await book("First")
    const waiting: Booked[] = []
    for (let index = 0; index < 40; index++) {
      waiting.push(await book(`P${index}`))
    }
    await call("leave", async (more) => test.api.cancelBooking(refOf(first), { ...guest, ...more }))
    await call("promote", async (more) =>
      test.api.promoteBooking({ bookingId: waiting[5]!.booking.id }, { ...maya, ...more })
    )
    await call("stop waiting", async (more) => test.api.cancelBooking(refOf(waiting[9]!), { ...guest, ...more }))
    // Someone who has a place leaves and someone new joins, while the new places are given away a part at a time.
    const later = { ...guest, waitUntil: () => undefined }
    meanwhile = async () => {
      await counted(async () => test.api.cancelBooking(refOf(waiting[5]!), later))
      await counted(async () => test.api.book({ ...ref, waitlist: true, ...typed("New") }, later))
    }
    await call("add seats", async (more) => test.api.updateSeries({ ...ref, capacity: 20 }, { ...maya, ...more }))
    isBusy = false
    await test.forget()
    expect((await see()).every(({ coming, waitlisted }) => coming === 20 && waitlisted === 19)).toBe(true)
    await checkEverything(test, undefined, { isPassedOn: true })

    // The waitlist ends, and everyone on it hears that once.
    await call("end it", async (more) => test.api.updateSeries({ ...ref, waitlist: null }, { ...maya, ...more }))
    const gone = (await test.sent("waitlist.expired")).map(({ data }) => (data as Told).booking.name)
    expect([gone.length, new Set(gone).size]).toEqual([19, 19])
    expect((await see()).every(({ coming, waitlisted }) => coming === 20 && waitlisted === 0)).toBe(true)
    await checkEverything(test)
    expect(test.errors).toEqual([])
    expect(Object.entries(most).filter(([, queries]) => queries > 35)).toEqual([])
  }, 240_000)
})

describe("a long waitlist", () => {
  it("tells everyone who got a place over several runs when a request can make few queries", async () => {
    const mostQueries = 60
    const { test, join, leave, update, see } = await open(
      { capacity: 1, waitlist: { mustConfirm: false } },
      {},
      { mostQueries }
    )
    const ann = await join("Ann")
    for (let index = 0; index < 60; index++) {
      await join(`P${index}`)
    }
    await test.forget()
    const counted = limitQueries(test.database, mostQueries)
    await counted(async () => leave(ann))
    await counted(async () => update({ capacity: 61 }))
    expect(await see()).toMatchObject({ coming: 60, waitlisted: 0 })
    let [runs, told] = [0, 0]
    while (told < 60 && runs < 20) {
      told = (await counted(async () => test.sent("booking.confirmed"))).result.length
      runs += 1
    }
    expect(runs).toBeGreaterThan(1)
    expect(told).toBe(60)
    expect(test.errors).toEqual([])
    await checkEverything(test, undefined, { isPassedOn: true })
  })
})
