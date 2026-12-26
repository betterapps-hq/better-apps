// A series that people sign up for as a whole: they get a place on all of its dates, and the series has one set of
// seats.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, guest, refusal, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Update = Omit<Parameters<TestApp["api"]["updateSeries"]>[0], "seriesId">
type Told = {
  booking: { id: string; status: string }
  events: { id: string; status: string; previousStatus?: string }[]
  people: { bookingId: string; canCancel: boolean }[]
}
type ToldAll = {
  eventIds: string[]
  people: { name: string; status: string; previousStatus?: string; eventIds: string[]; canCancel: boolean }[]
}

const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

/** A course on Mondays at 18:00, from 11 January on, for 5 weeks. */
const course: NewEvent = {
  title: "Epee, level 1",
  startTime: at("2027-01-11T18:00"),
  durationMinutes: 60,
  timeZone: "UTC",
  recurrence: "FREQ=WEEKLY;COUNT=5",
  bookedAsWhole: true,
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
  const seriesId = (await test.api.createEvent({ ...course, ...input }, maya)).seriesId!
  const from = at("2027-01-01T00:00")
  const dates = async () => (await test.api.listEvents({ seriesId, limit: 100, from }, maya)).events
  const ids = (await dates()).map(({ id }) => id)
  await test.forget()
  return {
    test,
    maya,
    seriesId,
    ids,
    dates,
    join: async (name: string, more: object = {}) => test.api.book({ seriesId, ...typed(name), ...more }, guest),
    joinAs: async (name: string, more: object = {}) => test.api.book({ seriesId, ...more }, test.as(name)),
    update: async (input: Update, as: object = maya) => test.api.updateSeries({ seriesId, ...input }, as),
    seats: async () => (await test.api.getSeries({ seriesId }, maya)).series.seatsLeft,
    /** What someone has on each date, as their own page shows it. */
    has: async ({ booking: { id }, key }: { booking: { id: string }; key: string | null }) => {
      const { booking, events } = await test.api.getBooking({ bookingId: id, ...(key ? { key } : {}) }, guest)
      return [booking.status, ...events.map(({ status }) => status)]
    },
    told: async (type: string) => (await test.sent(type)).map(({ data }) => data as Told),
    toldAll: async (type: string) => (await test.sent(type)).map(({ data }) => data as ToldAll)
  }
}

type Booked = Awaited<ReturnType<Awaited<ReturnType<typeof open>>["join"]>>

const refOf = ({ booking, key }: Booked) => ({ bookingId: booking.id, key: key! })
const idsOf = (events: readonly { id: string }[]) => events.map(({ id }) => id)

describe("signing up for a whole series", () => {
  it("gives a place on every date, with one booking and one message", async () => {
    const { test, seriesId, ids, join, seats, told } = await open()
    const booked = await join("Bo")
    expect(booked.booking).toMatchObject({ status: "confirmed", requestId: null })
    expect(idsOf(booked.events)).toEqual(ids)
    expect(booked.events.every(({ canReschedule }) => !canReschedule)).toBe(true)
    expect((await told("booking.confirmed")).map(({ events }) => idsOf(events))).toEqual([ids])
    expect(await seats()).toBe(2)
    const { series, viewer } = await test.api.getSeries({ seriesId }, guest)
    expect([series.bookedAsWhole, series.seatsLeft, viewer.canBook]).toEqual([true, 2, true])
    await checkEverything(test)
  })

  it("has one set of seats, and shows the series as full", async () => {
    const { test, maya, seriesId, ids, join, joinAs, seats } = await open()
    await Promise.all(["Ann", "Bo"].map(async (name) => join(name)))
    await joinAs("theo")
    expect(await seats()).toBe(0)
    expect(await refusal(join("Lee"))).toBe("FULL")
    expect((await test.api.getSeries({ seriesId }, guest)).viewer.canBook).toBe(false)
    expect((await test.api.getEvent({ eventId: ids[2]! }, guest)).event.seatsLeft).toBe(0)
    const input = { seriesId, person: { name: "Kim" } }
    expect(await refusal(test.api.book(input, maya))).toBe("FULL")
    expect((await test.api.book({ ...input, allowConflicts: true }, maya)).booking.status).toBe("confirmed")
    await checkEverything(test, { all: new Set(), over: new Set(), crowded: new Set(ids) })
  })

  it("isn't booked, joined or given up by the date", async () => {
    const { test, maya, ids, join } = await open()
    const booked = await join("Bo")
    expect(await refusal(test.api.book({ eventId: ids[1]!, ...typed("Lee") }, guest))).toBe("CONFLICT")
    expect(await refusal(test.api.invite({ eventId: ids[1]!, people: [{ email: "lee@client.test" }] }, maya))).toBe(
      "CONFLICT"
    )
    const one = { ...refOf(booked), eventId: ids[1]! }
    expect(await refusal(test.api.cancelBookingEvent(one, guest))).toBe("CONFLICT")
    expect(await refusal(test.api.rescheduleBooking({ ...one, toEventId: ids[2]! }, guest))).toBe("CONFLICT")
    expect(await refusal(test.api.cancelBooking({ ...refOf(booked), fromEventId: ids[2]! }, guest))).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("closes when the first date starts, unless it closes later", async () => {
    const { join } = await open()
    vi.setSystemTime(at("2027-01-11T18:00"))
    expect(await refusal(join("Bo"))).toBe("CLOSED")
    vi.setSystemTime(at("2027-01-04T08:00"))
    const later = await open({ closesAt: at("2027-01-26T00:00") })
    vi.setSystemTime(at("2027-01-18T18:30"))
    const booked = await later.join("Bo")
    expect(idsOf(booked.events)).toEqual(later.ids.slice(2))
    vi.setSystemTime(at("2027-01-26T00:01"))
    expect(await refusal(later.join("Lee"))).toBe("CLOSED")
    await checkEverything(later.test)
  })

  it("lets a host add someone while it's under way", async () => {
    const { test, maya, seriesId, ids } = await open()
    vi.setSystemTime(at("2027-01-18T18:30"))
    const booked = await test.api.book({ seriesId, person: { userId: "theo" } }, maya)
    expect(idsOf(booked.events)).toEqual(ids.slice(2))
    vi.setSystemTime(at("2027-02-08T18:30"))
    expect(await refusal(test.api.book({ seriesId, person: { name: "Lee" } }, maya))).toBe("CLOSED")
    await checkEverything(test)
  })

  it("can be kept to whoever a host lets in, once it's filled or by the app's own rule", async () => {
    const canBook = ({ series }: { series?: { title: string } | undefined }) => series?.title !== "Invited only"
    const filled = await open({}, { canBook })
    const inIt = await filled.joinAs("theo")
    await filled.update({ closesAt: new Date() })
    const invited = await open({ title: "Invited only" }, { canBook })
    for (const { test, maya, seriesId, joinAs } of [filled, invited]) {
      expect(["CLOSED", "FORBIDDEN"]).toContain(await refusal(joinAs("priya")))
      const { viewer } = await test.api.getSeries({ seriesId }, test.as("priya"))
      expect(viewer.canBook).toBe(false)
      // A host can still add someone, or ask them.
      const added = await test.api.book({ seriesId, person: { name: "Ann" } }, maya)
      expect(added.booking.status).toBe("confirmed")
      const { bookings } = await test.api.inviteToSeries({ seriesId, people: [{ userId: "priya" }] }, maya)
      const yes = { bookingId: bookings[0]!.id, answer: "yes" } as const
      expect((await test.api.answerInvitation(yes, test.as("priya"))).booking.status).toBe("confirmed")
      await checkEverything(test)
    }
    expect((await filled.test.api.getBooking(refOf(inIt), filled.test.as("theo"))).booking.status).toBe("confirmed")
  })

  it("keeps the booking someone has when they sign up again", async () => {
    const { test, joinAs, seats } = await open()
    const first = await joinAs("theo")
    await test.forget()
    const again = await joinAs("theo")
    expect(again.booking.id).toBe(first.booking.id)
    expect(await seats()).toBe(2)
    expect(await test.sent()).toEqual([])
    await checkEverything(test)
  })

  it("books once with one key, also sent twice at once", async () => {
    const { test, join, seats } = await open()
    const key = { idempotencyKey: "a-key-of-its-own" }
    const [first, second] = await Promise.all([join("Bo", key), join("Bo", key)])
    expect(first.booking.id).toBe(second.booking.id)
    expect((await join("Bo", key)).booking.id).toBe(first.booking.id)
    expect(await refusal(join("Lee", key))).toBe("CONFLICT")
    expect(await seats()).toBe(2)
    await checkEverything(test)
  })

  it("never has more people than seats when many sign up at once", async () => {
    const { test, join, seats } = await open({}, {}, { isShuffled: true })
    const answers = await Promise.all(
      Array.from({ length: 12 }, async (_, index) =>
        join(`Guest${index}`).then(
          () => "in",
          ({ code }: { code: string }) => code
        )
      )
    )
    expect(answers.filter((answer) => answer === "in").length).toBe(3)
    expect(answers.filter((answer) => answer === "FULL").length).toBe(9)
    expect(await seats()).toBe(0)
    await checkEverything(test)
  })

  it("asks the app's rule about the series", async () => {
    const { test, seriesId, join } = await open({}, { canBook: ({ series }) => series?.title !== course.title })
    expect(await refusal(join("Bo"))).toBe("UNAUTHENTICATED")
    expect(await refusal(test.api.book({ seriesId }, test.as("theo")))).toBe("FORBIDDEN")
    expect((await test.api.getSeries({ seriesId }, test.as("theo"))).viewer.canBook).toBe(false)
  })
})

describe("leaving a whole series", () => {
  it("gives up every date that's left, and the seat", async () => {
    const { test, join, has, seats, told } = await open()
    const booked = await join("Bo")
    await test.forget()
    vi.setSystemTime(at("2027-01-18T19:00"))
    const { booking } = await test.api.cancelBooking({ ...refOf(booked), reason: "I moved away" }, guest)
    expect(booking).toMatchObject({ status: "cancelled", reason: "I moved away", endedBy: { type: "attendee" } })
    expect(await has(booked)).toEqual(["cancelled", "confirmed", "confirmed", "cancelled", "cancelled", "cancelled"])
    expect(await seats()).toBe(3)
    const [sent, ...others] = await told("booking.cancelled")
    expect(others).toEqual([])
    expect(sent!.events.map(({ previousStatus }) => previousStatus)).toEqual(["confirmed", "confirmed", "confirmed"])
    // Once more changes nothing.
    await test.api.cancelBooking(refOf(booked), guest)
    expect((await told("booking.cancelled")).length).toBe(1)
    await checkEverything(test)
  })

  it("goes by the next date for how late it can be", async () => {
    const { test, maya, join, has } = await open({ minimumCancellationNotice: 24 * 60 })
    const booked = await join("Bo")
    const canCancel = async () => (await test.api.getBooking(refOf(booked), guest)).viewer.canCancel
    expect(await canCancel()).toBe(true)
    vi.setSystemTime(at("2027-01-10T19:00"))
    expect(await canCancel()).toBe(false)
    expect(await refusal(test.api.cancelBooking(refOf(booked), guest))).toBe("CLOSED")
    // The first one is over, and the next is a week away.
    vi.setSystemTime(at("2027-01-11T19:30"))
    expect(await canCancel()).toBe(true)
    vi.setSystemTime(at("2027-01-18T09:00"))
    await test.api.cancelBooking({ bookingId: booked.booking.id }, maya)
    expect(await has(booked)).toEqual(["cancelled", "confirmed", ...Array.from({ length: 4 }, () => "cancelled")])
    await checkEverything(test)
  })

  it("is refused once every date has started", async () => {
    const { test, join } = await open()
    const booked = await join("Bo")
    vi.setSystemTime(at("2027-02-08T18:00"))
    expect(await refusal(test.api.cancelBooking(refOf(booked), guest))).toBe("CLOSED")
  })

  it("lets someone back in with a new booking", async () => {
    const { test, joinAs, seats } = await open()
    const theo = test.as("theo")
    const first = await joinAs("theo")
    await test.api.cancelBooking({ bookingId: first.booking.id }, theo)
    const second = await joinAs("theo")
    expect(second.booking.id).not.toBe(first.booking.id)
    expect(await seats()).toBe(2)
    await checkEverything(test)
  })
})

describe("inviting people to a whole series", () => {
  const people = [{ userId: "theo" }, { email: "ann@client.test" }]

  it("is for all of it, and a yes takes a seat", async () => {
    const { test, maya, seriesId, ids, seats, told } = await open({ capacity: 1 })
    const invited = await test.api.inviteToSeries({ seriesId, people, comment: "Join us" }, maya)
    expect(invited.bookings).toMatchObject([
      { status: "invited", invitationComment: "Join us" },
      { status: "invited", email: "ann@client.test" }
    ])
    expect((await told("attendee.invited")).map(({ events }) => idsOf(events))).toEqual([ids, ids])
    await test.forget()
    expect(await seats()).toBe(1)
    const theo = test.as("theo")
    const bookingId = invited.bookings[0]!.id
    expect((await test.api.getSeries({ seriesId }, theo)).viewer).toMatchObject({ bookingId, mustAnswer: true })
    const { booking, events } = await test.api.answerInvitation({ bookingId, answer: "yes", comment: "Great" }, theo)
    expect([booking.status, ...events.map(({ status }) => status)]).toEqual(
      Array.from({ length: 6 }, () => "confirmed")
    )
    expect(await seats()).toBe(0)
    expect((await test.sent()).map(({ type }) => type)).toEqual(["attendee.answered"])
    const second = { bookingId: invited.bookings[1]!.id, key: "" }
    second.key = (await test.api.getBookingKeys({ bookingIds: [second.bookingId] })).keys[second.bookingId]!
    expect(await refusal(test.api.answerInvitation({ ...second, answer: "yes" }, guest))).toBe("FULL")
    expect((await test.api.answerInvitation({ ...second, answer: "maybe" }, guest)).booking.status).toBe("invited")
    await checkEverything(test)
  })

  it("takes a no after a yes, which frees the seat, and a yes again", async () => {
    const { test, maya, seriesId, seats } = await open()
    const theo = test.as("theo")
    const { bookings } = await test.api.inviteToSeries({ seriesId, people: [{ userId: "theo" }] }, maya)
    const say = async (answer: "yes" | "no" | "maybe") =>
      (await test.api.answerInvitation({ bookingId: bookings[0]!.id, answer }, theo)).booking.status
    expect([await say("yes"), await seats()]).toEqual(["confirmed", 2])
    expect([await say("no"), await seats()]).toEqual(["invited", 3])
    expect([await say("yes"), await seats()]).toEqual(["confirmed", 2])
    expect((await test.api.listEvents({ mine: true }, theo)).events.length).toBe(5)
    await checkEverything(test)
  })

  it("leaves out who's in it, asked to be, or was invited", async () => {
    const { test, maya, seriesId, ids, join, joinAs } = await open()
    await joinAs("theo")
    await join("Ann")
    const all = [...people, { userId: "maya" }, { email: "new@client.test" }, { email: "new@client.test" }]
    const invited = await test.api.inviteToSeries({ seriesId, people: all }, maya)
    expect(invited.bookings.map(({ email }) => email)).toEqual(["new@client.test"])
    expect(invited.alreadyIn).toEqual([...people, { userId: "maya" }, { email: "new@client.test" }])
    const again = { seriesId, people: [{ email: "new@client.test" }] }
    expect((await test.api.inviteToSeries(again, maya)).bookings).toEqual([])
    expect(await refusal(test.api.inviteToSeries({ ...again, fromEventId: ids[1]! }, maya))).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("gives someone who was invited their place when they book it", async () => {
    const { test, maya, seriesId, joinAs, seats, told } = await open({ opensAt: at("2027-01-10T00:00") })
    const { bookings } = await test.api.inviteToSeries({ seriesId, people: [{ userId: "theo" }] }, maya)
    expect(await refusal(joinAs("priya"))).toBe("CLOSED")
    const canBook = async (name: string) => (await test.api.getSeries({ seriesId }, test.as(name))).viewer.canBook
    expect([await canBook("priya"), await canBook("theo")]).toEqual([false, true])
    await test.forget()
    const booked = await joinAs("theo")
    expect(await canBook("theo")).toBe(false)
    expect(booked.booking).toMatchObject({ id: bookings[0]!.id, status: "confirmed" })
    expect(await seats()).toBe(2)
    expect((await told("booking.confirmed")).length).toBe(1)
    await checkEverything(test)
  })
})

describe("one date of a whole series", () => {
  it("can be said no to until it starts, and the place stays", async () => {
    const { test, maya, ids, joinAs, seats } = await open({ minimumCancellationNotice: 7 * 24 * 60 })
    const theo = test.as("theo")
    const { booking } = await joinAs("theo")
    const say = async (answer: "yes" | "no", index = 1) =>
      (await test.api.answerBookingEvent({ bookingId: booking.id, eventId: ids[index]!, answer }, theo)).events.map(
        (event) => [event.status, event.answer]
      )
    const all = Array.from({ length: 5 }, () => ["confirmed", "yes"])
    expect(await say("no")).toEqual([all[0], ["confirmed", "no"], ...all.slice(2)])
    expect(await seats()).toBe(2)
    await checkEverything(test)
    // They're free then, and the host sees who said no.
    const busy = await test.api.listAttendees({ eventId: ids[1]!, answer: ["no"] }, maya)
    expect(busy.attendees).toMatchObject([{ userId: "theo", status: "confirmed", answer: "no" }])
    expect((await test.sent("attendee.answered")).length).toBe(1)
    expect(await say("yes")).toEqual(all)
    vi.setSystemTime(at("2027-01-18T17:59"))
    await say("no")
    vi.setSystemTime(at("2027-01-18T18:00"))
    expect(await refusal(say("yes"))).toBe("CLOSED")
    await checkEverything(test)
  })

  it("has no answer of its own while someone is invited or waits to be let in", async () => {
    const { test, maya, seriesId, ids, joinAs } = await open({ requiresConfirmation: true })
    const { bookings } = await test.api.inviteToSeries({ seriesId, people: [{ userId: "theo" }] }, maya)
    const say = async (bookingId: string, name: string) =>
      refusal(test.api.answerBookingEvent({ bookingId, eventId: ids[0]!, answer: "no" }, test.as(name)))
    expect(await say(bookings[0]!.id, "theo")).toBe("CONFLICT")
    expect(await say((await joinAs("priya")).booking.id, "priya")).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("moves with everyone in the series, and whoever said no stays free", async () => {
    const { test, maya, ids, join, joinAs, update } = await open()
    const theo = test.as("theo")
    const { booking } = await joinAs("theo")
    await join("Bo")
    await test.api.answerBookingEvent({ bookingId: booking.id, eventId: ids[1]!, answer: "no" }, theo)
    await test.forget()
    await test.api.updateEvent({ eventId: ids[1]!, startTime: at("2027-01-19T17:00") }, maya)
    await checkEverything(test)
    const sent = await test.sent("event.rescheduled")
    expect((sent[0]!.data as ToldAll).people.map(({ name, status }) => [name, status]).sort()).toEqual([
      ["Bo", "confirmed"],
      ["Theo Park", "confirmed"]
    ])
    await update({ startTime: at("2027-01-11T19:00") })
    await checkEverything(test)
    await test.api.answerBookingEvent({ bookingId: booking.id, eventId: ids[1]!, answer: "yes" }, theo)
    await checkEverything(test)
  })

  it("comes back with whoever is in the series then", async () => {
    const { test, maya, ids, join, joinAs, has, dates } = await open()
    const bo = await join("Bo")
    await joinAs("theo")
    await test.api.cancelEvent({ eventId: ids[2]!, reason: "Snow" }, maya)
    expect(await has(bo)).toEqual(["confirmed", "confirmed", "confirmed", "cancelled", "confirmed", "confirmed"])
    await checkEverything(test)
    await test.api.cancelBooking(refOf(bo), guest)
    const kim = await join("Kim")
    expect(await has(kim)).toEqual(["confirmed", "confirmed", "confirmed", "cancelled", "confirmed", "confirmed"])
    await test.api.updateEvent({ eventId: ids[2]!, status: "scheduled", startTime: at("2027-02-20T10:00") }, maya)
    expect(await has(bo)).toEqual(Array.from({ length: 6 }, () => "cancelled"))
    expect(await has(kim)).toEqual(Array.from({ length: 6 }, () => "confirmed"))
    expect((await dates()).map(({ coming }) => coming)).toEqual([2, 2, 2, 2, 2])
    await checkEverything(test)
  })

  it("keeps the settings that are about the series", async () => {
    const { test, maya, ids, update } = await open()
    const wrong = async (input: object) => refusal(test.api.updateEvent({ eventId: ids[1]!, ...input }, maya))
    expect(await wrong({ capacity: 5 })).toBe("INVALID_INPUT")
    expect(await wrong({ isPublic: false })).toBe("INVALID_INPUT")
    const { event } = await test.api.updateEvent({ eventId: ids[1]!, location: "Hall 2" }, maya)
    expect(event.location).toBe("Hall 2")
    expect(await refusal(update({ fromEventId: ids[1]!, disableCancelling: true }))).toBe("INVALID_INPUT")
    expect((await update({ capacity: 5 })).series.seatsLeft).toBe(5)
  })
})

describe("a list of bookings", () => {
  it("goes by the booking's own status", async () => {
    const { test, maya, seriesId, ids, join, joinAs } = await open({ capacity: 10 })
    const asked = await open({ requiresConfirmation: true })
    const bo = await join("Bo")
    await join("Ann")
    await test.api.inviteToSeries({ seriesId, people: [{ email: "lee@client.test" }] }, maya)
    await joinAs("theo")
    const list = async (status?: string[], more: object = {}) => {
      const input = { ...more, ...(status ? { status: status as ["confirmed"] } : {}) }
      const { bookings } = await test.api.listBookings(input, maya)
      return bookings.map(({ booking }) => `${booking.name ?? booking.email} ${booking.status}`).sort()
    }
    const isIn = ["Ann confirmed", "Bo confirmed", "Theo Park confirmed"]
    await test.api.cancelEvent({ eventId: ids[1]! }, maya)
    expect(await list(["confirmed"])).toEqual(isIn)
    expect(await list(["cancelled"])).toEqual([])
    expect(await list(["invited", "declined"])).toEqual(["lee@client.test invited"])
    vi.setSystemTime(at("2027-01-26T12:00"))
    await test.api.cancelBooking(refOf(bo), guest)
    expect(await list(["confirmed"])).toEqual([isIn[0], isIn[2]])
    expect(await list(["cancelled"])).toEqual(["Bo cancelled"])
    // Also in what's over, where Bo had a place.
    const past = { to: at("2027-01-20T00:00"), direction: "desc" }
    expect(await list(["confirmed"], past)).toEqual([isIn[0], isIn[2]])
    expect(await list(["cancelled"], past)).toEqual(["Bo cancelled"])
    expect((await list(undefined, past)).length).toBe(4)
    await test.api.cancelSeries({ seriesId }, maya)
    expect((await list(["confirmed"], { from: at("2027-01-01T00:00") })).length).toBe(2)

    await checkEverything(test)

    // A request that ran out is declined, also before its timer has said so.
    vi.setSystemTime(at("2027-01-04T08:00"))
    await asked.join("Kim")
    const requests = async (status: "pending" | "declined") =>
      (await asked.test.api.listBookings({ status: [status] }, asked.maya)).bookings.length
    expect([await requests("pending"), await requests("declined")]).toEqual([1, 0])
    vi.setSystemTime(course.startTime as Date)
    expect([await requests("pending"), await requests("declined")]).toEqual([0, 1])
    await checkEverything(asked.test)
  })

  it("has everyone in the series, also on a date that's cancelled or over", async () => {
    const { test, maya, seriesId, ids, join } = await open()
    const bo = await join("Bo")
    await join("Ann")
    const list = async (status: "confirmed" | "cancelled", more: object) => {
      const { bookings } = await test.api.listBookings({ ...more, status: [status] }, maya)
      return bookings.map(({ booking }) => booking.name).sort()
    }
    await test.api.cancelEvent({ eventId: ids[1]! }, maya)
    const { event } = await test.api.getEvent({ eventId: ids[1]! }, maya)
    const { startTime: from, endTime: to } = event
    for (const about of [{ eventId: ids[1]! }, { from, to }]) {
      expect(await list("confirmed", about)).toEqual(["Ann", "Bo"])
      expect(await list("cancelled", about)).toEqual([])
    }
    // Whoever leaves later keeps what they had on a date that's over, and isn't in the series.
    vi.setSystemTime(at("2027-01-26T12:00"))
    await test.api.cancelBooking(refOf(bo), guest)
    for (const about of [
      { eventId: ids[0]!, from: at("2027-01-01T00:00") },
      { seriesId, from: at("2027-01-01T00:00"), to }
    ]) {
      expect(await list("confirmed", about)).toEqual(["Ann"])
      expect(await list("cancelled", about)).toEqual(["Bo"])
    }
  })

  it("has everyone under cancelled when the series is", async () => {
    const { test, maya, seriesId, join } = await open()
    await join("Bo")
    await test.api.cancelSeries({ seriesId }, maya)
    const count = async (status: "confirmed" | "cancelled") =>
      (await test.api.listBookings({ status: [status] }, maya)).bookings.length
    expect([await count("confirmed"), await count("cancelled")]).toEqual([0, 1])
  })
})

describe("changing a whole series", () => {
  it("lets everyone leave until they say yes to the new time", async () => {
    const { test, ids, joinAs, update } = await open({ disableCancelling: true })
    const theo = test.as("theo")
    const { booking } = await joinAs("theo")
    const canCancel = async () => (await test.api.getBooking({ bookingId: booking.id }, theo)).viewer.canCancel
    expect(await canCancel()).toBe(false)
    await test.api.updateEvent({ eventId: ids[1]!, startTime: at("2027-01-19T18:00") }, test.as("maya"))
    // For one date they say no to that date.
    expect(await canCancel()).toBe(false)
    await update({ startTime: at("2027-01-11T07:00") })
    expect(await canCancel()).toBe(true)
    await test.api.answerBookingEvent({ bookingId: booking.id, eventId: ids[2]!, answer: "yes" }, theo)
    expect(await canCancel()).toBe(false)
    await checkEverything(test)
  })

  it("gives everyone in it the dates that are added", async () => {
    const { test, maya, seriesId, join, joinAs, update, has, toldAll } = await open({ requiresConfirmation: true })
    const theo = await joinAs("theo")
    const answer = { bookingId: theo.booking.id, requestId: theo.booking.requestId!, status: "confirmed" as const }
    await test.api.answerRequest(answer, maya)
    const bo = await join("Bo")
    const { bookings } = await test.api.inviteToSeries({ seriesId, people: [{ userId: "priya" }] }, maya)
    await test.api.answerInvitation({ bookingId: bookings[0]!.id, answer: "no", comment: "Away" }, test.as("priya"))
    await test.forget()
    await update({ recurrence: "FREQ=WEEKLY;COUNT=7" })
    await checkEverything(test)
    expect(await has(bo)).toEqual(Array.from({ length: 8 }, () => "pending"))
    const { events } = await test.api.getBooking({ bookingId: bookings[0]!.id }, maya)
    expect(events.map(({ status, comment }) => [status, comment])).toEqual(
      Array.from({ length: 7 }, () => ["invited", "Away"])
    )
    const [sent] = await toldAll("series.extended")
    expect(sent!.eventIds.length).toBe(2)
    expect(sent!.people.map(({ name, status, eventIds }) => [name, status, eventIds.length]).sort()).toEqual([
      ["Bo", "pending", 2],
      ["Priya Shah", "invited", 2],
      ["Theo Park", "confirmed", 2]
    ])
  })

  it("keeps the booking of someone who signs up again before they have their place on the added dates", async () => {
    let meanwhile: (() => Promise<unknown>) | null = null
    const { test, joinAs, update, seats } = await open(
      { closesAt: at("2027-06-01T00:00"), capacity: 10 },
      { limits: { rowsPerChange: 2 } },
      {
        onMessage: async () => {
          const run = meanwhile
          meanwhile = null
          await run?.()
        }
      }
    )
    const joinAll = async () => {
      const ids: string[] = []
      for (const name of ["theo", "priya", "sam"]) {
        ids.push((await joinAs(name)).booking.id)
      }
      return ids
    }
    const booked = await joinAll()
    await test.goTo(at("2027-02-10T09:00"))
    await test.forget()
    let again: string[] = []
    // Only the first of them has a place on the added dates by then.
    meanwhile = async () => (again = await joinAll())
    await update({ recurrence: "FREQ=WEEKLY;COUNT=7" })
    await test.forget()
    expect(again).toEqual(booked)
    expect(await seats()).toBe(7)
    await checkEverything(test)
  })

  it("does the same as time passes, in a series with no end", async () => {
    const { test, maya, ids, joinAs, dates } = await open(
      { recurrence: "FREQ=WEEKLY", closesAt: at("2027-06-01T00:00") },
      { limits: { daysPlannedAhead: 30, rowsPerChange: 4 } }
    )
    const booked = []
    for (const name of ["theo", "priya", "sam"]) {
      booked.push(await joinAs(name))
    }
    const before = ids.length
    await test.goTo(at("2027-01-26T09:00"))
    expect((await dates()).length).toBeGreaterThan(before)
    await checkEverything(test)
    expect((await dates()).at(-1)!.coming).toBe(3)
    for (const { booking } of booked) {
      const { events } = await test.api.getBooking({ bookingId: booking.id }, maya)
      expect(events.map(({ id }) => id)).toEqual((await dates()).map(({ id }) => id))
    }
  })

  it("brings a series back that was cancelled, with everyone who was in it", async () => {
    const { test, maya, seriesId, ids, joinAs, seats } = await open()
    const { booking } = await joinAs("theo")
    await test.api.cancelSeries({ seriesId, reason: "Not enough people" }, maya)
    const theo = test.as("theo")
    const read = async () => (await test.api.getBooking({ bookingId: booking.id }, theo)).booking
    expect(await read()).toMatchObject({ status: "cancelled", reason: "Not enough people" })
    expect(await seats()).toBe(0)
    expect(await refusal(joinAs("priya"))).toBe("CONFLICT")
    await checkEverything(test)
    await test.api.updateEvent({ eventId: ids[4]!, status: "scheduled" }, maya)
    expect(await read()).toMatchObject({ status: "confirmed", reason: null })
    expect(await seats()).toBe(2)
    await checkEverything(test)
  })

  it("ends the requests with its last date, however that's cancelled", async () => {
    const { test, maya, ids, join, joinAs, has } = await open({ requiresConfirmation: true })
    const theo = await joinAs("theo")
    const answer = { bookingId: theo.booking.id, requestId: theo.booking.requestId!, status: "confirmed" as const }
    await test.api.answerRequest(answer, maya)
    const bo = await join("Bo")
    for (const eventId of ids) {
      expect((await has(bo))[0]).toBe("pending")
      await test.api.cancelEvent({ eventId }, maya)
      await checkEverything(test)
    }
    expect(await has(bo)).toEqual(Array.from({ length: 6 }, () => "cancelled"))
    await test.api.updateEvent({ eventId: ids[0]!, status: "scheduled" }, maya)
    expect((await has(bo))[0]).toBe("cancelled")
    expect((await test.api.getBooking({ bookingId: theo.booking.id }, maya)).booking.status).toBe("confirmed")
    await checkEverything(test)
  })
})

describe("asking to join a whole series", () => {
  const asking = { requiresConfirmation: true, confirmWithin: 24 * 60 }

  it("takes one yes for all of it", async () => {
    const { test, maya, seriesId, joinAs, seats, told } = await open(asking)
    const booked = await joinAs("theo")
    expect(booked.booking).toMatchObject({ status: "pending", answerBy: at("2027-01-05T08:00") })
    expect(await seats()).toBe(2)
    expect((await told("booking.requested")).length).toBe(1)
    const { series, viewer } = await test.api.getSeries({ seriesId }, maya)
    expect([series.seatsLeft, viewer.canDecide]).toEqual([2, true])
    const answer = { bookingId: booked.booking.id, requestId: booked.booking.requestId!, status: "confirmed" as const }
    const { booking, events } = await test.api.answerRequest(answer, maya)
    expect([booking.status, ...events.map(({ status }) => status)]).toEqual(
      Array.from({ length: 6 }, () => "confirmed")
    )
    const [sent] = await told("booking.confirmed")
    expect(sent!.events.map(({ previousStatus }) => previousStatus)).toEqual(Array.from({ length: 5 }, () => "pending"))
    expect((await test.api.getSeries({ seriesId }, maya)).viewer.canDecide).toBe(false)
    await checkEverything(test)
  })

  it("ends with a no, and the seat is free again", async () => {
    const { test, maya, join, has, seats } = await open({ ...asking, capacity: 1 })
    const booked = await join("Bo")
    expect(await refusal(join("Lee"))).toBe("FULL")
    const answer = { bookingId: booked.booking.id, requestId: booked.booking.requestId!, status: "declined" as const }
    const { booking } = await test.api.answerRequest({ ...answer, reason: "Too early for you" }, maya)
    expect(booking).toMatchObject({ status: "declined", reason: "Too early for you" })
    expect(await has(booked)).toEqual(Array.from({ length: 6 }, () => "declined"))
    expect(await seats()).toBe(1)
    await checkEverything(test)
  })

  it("runs out when nobody answers, also before the timer has said so", async () => {
    const { test, seriesId, join, joinAs, has, seats, told } = await open({ ...asking, capacity: 1 })
    const booked = await joinAs("theo")
    vi.setSystemTime(at("2027-01-05T08:00"))
    expect(await has(booked)).toEqual(Array.from({ length: 6 }, () => "declined"))
    expect(await seats()).toBe(1)
    const { viewer } = await test.api.getSeries({ seriesId }, test.as("theo"))
    expect(viewer).toMatchObject({ bookingId: null, role: null, canBook: true, canCancel: false })
    await test.forget()
    await test.goTo(at("2027-01-05T08:01"))
    const { booking } = await test.api.getBooking(refOf(booked), guest)
    expect(booking.endedBy).toMatchObject({ type: "system", rule: "noAnswer" })
    expect((await told("booking.declined")).length).toBeLessThanOrEqual(1)
    expect((await join("Lee")).booking.status).toBe("pending")
    await checkEverything(test)
  })

  it("has to be answered before the next date at the latest", async () => {
    const { join } = await open({ requiresConfirmation: true, confirmWithin: null })
    expect((await join("Bo")).booking.answerBy).toEqual(course.startTime)
  })

  it("stays open when a date moves or is cancelled, and ends with the series", async () => {
    const { test, maya, ids, join, update, has, toldAll } = await open({ ...asking, confirmWithin: 6 * 24 * 60 })
    const booked = await join("Bo")
    await test.api.updateEvent({ eventId: ids[1]!, startTime: at("2027-01-19T18:00") }, maya)
    await update({ startTime: at("2027-01-11T19:00") })
    await test.api.cancelEvent({ eventId: ids[2]! }, maya)
    expect(await has(booked)).toEqual(["pending", "pending", "pending", "cancelled", "pending", "pending"])
    await checkEverything(test)
    await test.forget()
    await test.api.cancelSeries({ seriesId: booked.events[0]!.seriesId! }, maya)
    expect(await has(booked)).toEqual(Array.from({ length: 6 }, () => "cancelled"))
    const [sent] = await toldAll("series.cancelled")
    expect(sent!.people).toMatchObject([{ name: "Bo", previousStatus: "pending", status: "cancelled" }])
    await checkEverything(test)
  })
})
