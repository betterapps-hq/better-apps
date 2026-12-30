// Asking people to come to every date of a series.
import { describe, expect, it } from "vite-plus/test"
import { at, guest, hostedBy, limitQueries, refusal, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Input = Omit<Parameters<TestApp["api"]["inviteToSeries"]>[0], "seriesId">

const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

/** A series on Tuesdays at 18:00, from 5 January on, for 6 weeks. */
const tuesdays: NewEvent = {
  title: "Epee for beginners",
  startTime: at("2027-01-05T18:00"),
  durationMinutes: 90,
  timeZone: "UTC",
  recurrence: "FREQ=WEEKLY;COUNT=6",
  capacity: 2
}

async function open(input: Partial<NewEvent> = {}, options: Parameters<typeof setup>[0] = {}) {
  const test = setup(options) as TestApp
  const maya = test.as("maya")
  const seriesId = (await test.api.createEvent({ ...tuesdays, ...input }, maya)).seriesId!
  const from = at("2027-01-01T00:00")
  const ids = (await test.api.listEvents({ seriesId, limit: 100, from }, maya)).events.map(({ id }) => id)
  await test.forget()
  return {
    test,
    maya,
    seriesId,
    ids,
    invite: async (input: Input, as: object = maya) => test.api.inviteToSeries({ seriesId, ...input }, as),
    refOf: async (bookingId: string) => {
      const { keys } = await test.api.getBookingKeys({ bookingIds: [bookingId] })
      return { bookingId, key: keys[bookingId]! }
    }
  }
}

describe("inviting people to a series", () => {
  it("gives each of them one booking with every date that's ahead, and one message", async () => {
    const { test, ids, invite, refOf } = await open()
    await test.goTo(at("2027-01-06T09:00"))
    const { bookings, alreadyIn } = await invite({
      people: [typed("Ann"), { userId: "theo" }],
      comment: "Bring a glove"
    })
    expect(alreadyIn).toEqual([])
    expect(bookings).toMatchObject([
      { name: "Ann", status: "invited", invitationComment: "Bring a glove" },
      { name: "Theo Park", status: "invited" }
    ])
    const sent = await test.sent()
    expect(sent.map(({ type }) => type)).toEqual(["attendee.invited", "attendee.invited"])
    expect(sent[0]?.data).toMatchObject({
      booking: { id: bookings[0]!.id },
      events: ids.slice(1).map((id) => ({ id, status: "invited" })),
      people: [{ name: "Ann" }],
      comment: "Bring a glove"
    })
    const ref = await refOf(bookings[0]!.id)
    const seen = await test.api.getBooking(ref, guest)
    expect(seen.booking.invitationComment).toBe("Bring a glove")
    expect(seen.events.map(({ id }) => id)).toEqual(ids.slice(1))
    await checkEverything(test)
  })

  it("lets them answer for all of it, or for one date", async () => {
    const { test, maya, ids, invite, refOf } = await open()
    const { bookings } = await invite({ people: [typed("Ann")] })
    const ref = await refOf(bookings[0]!.id)
    await test.api.answerInvitation({ ...ref, answer: "yes" }, guest)
    await test.api.answerBookingEvent({ ...ref, eventId: ids[2]!, answer: "no", comment: "A wedding" }, guest)
    const { events } = await test.api.getBooking(ref, guest)
    expect(events.map(({ status, answer }) => [status, answer])).toEqual(
      ids.map((_, index) => (index === 2 ? ["invited", "no"] : ["confirmed", "yes"]))
    )
    expect((await test.api.getEvent({ eventId: ids[0]! }, maya)).event.seatsLeft).toBe(1)
    await checkEverything(test)
  })

  it("only asks them for the dates they aren't in", async () => {
    const { test, maya, ids, invite } = await open({ isPublic: true })
    await test.api.book({ eventId: ids[0]!, ...typed("Ann") }, guest)
    await test.api.invite({ eventId: ids[3]!, people: [typed("Ann")] }, maya)
    await test.api.book({ eventId: ids[1]! }, test.as("theo"))
    await test.forget()
    const { bookings, alreadyIn } = await invite({ people: [typed("Ann"), { userId: "theo" }] })
    expect(alreadyIn).toEqual([])
    const events = (await test.sent("attendee.invited")).map(
      ({ data }) => (data as { events: { id: string }[] }).events
    )
    expect(events.map((some) => some.map(({ id }) => id))).toEqual([
      [ids[1], ids[2], ids[4], ids[5]],
      [ids[0], ids[2], ids[3], ids[4], ids[5]]
    ])
    expect(bookings).toHaveLength(2)
    await test.forget()
    const again = await invite({ people: [typed("Ann"), { userId: "theo" }, typed("Bo"), { email: "BO@client.test" }] })
    expect(again.alreadyIn).toEqual([typed("Ann"), { userId: "theo" }, { email: "bo@client.test" }])
    expect(again.bookings.map(({ name }) => name)).toEqual(["Bo"])
    await checkEverything(test)
  })

  it("doesn't ask a host for the dates they host", async () => {
    const { test, ids, invite } = await open()
    await test.api.updateEvent({ eventId: ids[4]!, hosts: hostedBy("theo") }, test.as("ada"))
    await test.forget()
    const { bookings, alreadyIn } = await invite({ people: [{ userId: "maya" }, { userId: "theo" }] })
    expect(alreadyIn).toEqual([])
    const events = (await test.sent("attendee.invited")).map(
      ({ data }) => (data as { events: { id: string }[] }).events
    )
    expect(events.map((some) => some.map(({ id }) => id))).toEqual([[ids[4]], ids.filter((id) => id !== ids[4])])
    expect(bookings).toHaveLength(2)
    await checkEverything(test)
  })

  it("can start with one of the dates, and leaves out the cancelled ones", async () => {
    const { test, maya, ids, invite } = await open()
    await test.api.cancelEvent({ eventId: ids[4]! }, maya)
    await test.forget()
    await invite({ fromEventId: ids[3]!, people: [typed("Ann")] })
    const [sent] = await test.sent("attendee.invited")
    expect(sent?.data).toMatchObject({ events: [{ id: ids[3] }, { id: ids[5] }] })
    await test.api.cancelEvent({ eventId: ids[5]! }, maya)
    expect(await refusal(invite({ fromEventId: ids[5]!, people: [typed("Bo")] }))).toBe("CONFLICT")
    await test.goTo(at("2027-03-01T09:00"))
    expect(await refusal(invite({ people: [typed("Bo")] }))).toBe("CLOSED")
    await checkEverything(test)
  })

  it("is for its hosts and managers, who can only name members", async () => {
    const { test, invite } = await open(
      {},
      { hooks: { before: { inviteToSeries: ({ input, series }) => ({ ...input, comment: series.title }) } } }
    )
    const people = [typed("Ann")]
    expect(await refusal(invite({ people }, test.as("theo")))).toBe("FORBIDDEN")
    expect(await refusal(invite({ people }, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(invite({ people: [{ userId: "gus" }] }))).toBe("INVALID_INPUT")
    expect((await invite({ people }, test.as("ada"))).bookings[0]?.invitationComment).toBe("Epee for beginners")
  })

  it("says how many people fit in one call", async () => {
    const { test, invite } = await open({}, { limits: { rowsPerChange: 20 } })
    const people = Array.from({ length: 4 }, (_, index) => typed(`Person${index}`))
    const refused = await invite({ people }).catch((error: { issues?: unknown }) => error)
    expect(refused).toMatchObject({
      issues: [{ path: ["people"], message: "With 6 dates, one call can invite up to 3 people." }]
    })
    expect((await invite({ people: people.slice(1) })).bookings).toHaveLength(3)
    await checkEverything(test)
  })

  it("asks a hundred people for ten dates in few queries", async () => {
    const { test, maya, seriesId } = await open({ recurrence: "FREQ=WEEKLY;COUNT=10" })
    const people = Array.from({ length: 100 }, (_, index) => typed(`Person${index}`))
    const limited = limitQueries(test.database)
    let delivery: Promise<unknown> = Promise.resolve()
    const waitUntil = (promise: Promise<unknown>) => void (delivery = promise)
    const { result, queries } = await limited(async () =>
      test.api.inviteToSeries({ seriesId, people }, { ...maya, waitUntil })
    )
    await delivery
    expect(result.bookings).toHaveLength(100)
    expect(queries).toBeLessThanOrEqual(25)
    const again = await limited(async () => test.api.inviteToSeries({ seriesId, people }, maya))
    expect(again.result.alreadyIn).toHaveLength(100)
    await checkEverything(test)
  })

  it("takes a yes to every date of a year in few queries too", async () => {
    const { test, maya, seriesId } = await open({ recurrence: "FREQ=WEEKLY;COUNT=52" })
    const { bookings } = await test.api.inviteToSeries({ seriesId, people: [{ userId: "theo" }] }, maya)
    const { id: bookingId } = bookings[0]!
    const { result, queries } = await limitQueries(test.database)(async () =>
      test.api.answerInvitation({ bookingId, answer: "yes" }, test.as("theo"))
    )
    expect(queries).toBeLessThanOrEqual(20)
    expect(new Set(result.events.map(({ status }) => status))).toEqual(new Set(["confirmed"]))
    await checkEverything(test)
  })

  it("asks nobody twice when two hosts invite the same people at once", async () => {
    const test = setup({}, { isShuffled: true }) as TestApp
    const ada = test.as("ada")
    const { seriesId } = await test.api.createEvent({ ...tuesdays, hosts: hostedBy("maya", "theo") }, ada)
    const { events } = await test.api.listEvents({ seriesId: seriesId! }, ada)
    const people = [typed("Ann"), typed("Bo"), typed("Cy")]
    const answers = await Promise.all([
      test.api.inviteToSeries({ seriesId: seriesId!, people }, test.as("maya")),
      test.api.inviteToSeries({ seriesId: seriesId!, people }, test.as("theo")),
      test.api.invite({ eventId: events[2]!.id, people }, ada)
    ])
    const rows = await Promise.all(
      events.map(async ({ id }) => test.api.listAttendees({ eventId: id }, ada).then((page) => page.attendees.length))
    )
    expect(rows).toEqual(events.map(() => 3))
    expect(answers.flatMap(({ alreadyIn }) => alreadyIn).length).toBeGreaterThanOrEqual(3)
    await checkEverything(test)
  })
})
