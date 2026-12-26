// Who's in a series that's booked as a whole, and giving everyone in a list a place in a series.
import { describe, expect, it, vi } from "vite-plus/test"
import { z } from "zod"
import { at, guest, limitQueries, refusal, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Filter = Omit<Parameters<TestApp["api"]["listSeriesAttendees"]>[0], "seriesId">
type People = Parameters<TestApp["api"]["addSeriesAttendees"]>[0]["people"]

const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

const course: NewEvent = {
  title: "Epee, level 1",
  startTime: at("2027-01-11T18:00"),
  durationMinutes: 60,
  timeZone: "UTC",
  recurrence: "FREQ=WEEKLY;COUNT=4",
  bookedAsWhole: true,
  isPublic: true,
  capacity: 10
}

/** People are in the order they came, so not all at the same moment. */
const laterOn = () => vi.setSystemTime(Date.now() + 1000)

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
    join: async (name: string) => {
      laterOn()
      return test.api.book({ seriesId, ...typed(name) }, guest)
    },
    add: async (people: People, as: object = maya) => test.api.addSeriesAttendees({ seriesId, people }, as),
    list: async (filter: Filter = {}) => test.api.listSeriesAttendees({ seriesId, ...filter }, maya)
  }
}

const nameOf = ({ name, email }: { name: string | null; email: string | null }) => name ?? email

describe("listSeriesAttendees", () => {
  it("has everyone in the series once, with how many have each status and answer", async () => {
    const { test, maya, seriesId, ids, join, list } = await open({ requiresConfirmation: true })
    const bo = await join("Bo")
    const ann = await join("Ann")
    await join("Kim")
    const bookings = []
    for (const person of [{ userId: "theo" }, { userId: "priya" }, { email: "lee@client.test" }]) {
      laterOn()
      bookings.push(...(await test.api.inviteToSeries({ seriesId, people: [person] }, maya)).bookings)
    }
    const say = { bookingId: bookings[0]!.id, answer: "maybe" as const, comment: "If I can get off work" }
    await test.api.answerInvitation(say, test.as("theo"))
    await test.api.answerInvitation({ bookingId: bookings[1]!.id, answer: "yes" }, test.as("priya"))
    const answer = async ({ booking }: typeof bo, status: "confirmed" | "declined") =>
      test.api.answerRequest({ bookingId: booking.id, requestId: booking.requestId!, status }, maya)
    await answer(bo, "confirmed")
    await answer(ann, "declined")

    const { attendees, counts, cursor } = await list()
    expect(attendees.map((one) => [nameOf(one), one.status, one.answer])).toEqual([
      ["Bo", "confirmed", "yes"],
      ["Kim", "pending", "yes"],
      ["Theo Park", "invited", "maybe"],
      ["Priya Shah", "confirmed", "yes"],
      ["lee@client.test", "invited", null]
    ])
    expect(attendees[2]).toMatchObject({
      id: say.bookingId,
      bookingId: say.bookingId,
      userId: "theo",
      isInvited: true,
      comment: say.comment,
      attended: null
    })
    expect(counts).toEqual({
      status: { confirmed: 2, pending: 1, offered: 0, waitlisted: 0, invited: 2, declined: 1, cancelled: 0 },
      answer: { yes: 3, no: 0, maybe: 1, none: 1 }
    })
    expect(cursor).toBe(null)

    const names = async (filter: Filter) => (await list(filter)).attendees.map(nameOf)
    expect(await names({ status: "declined" })).toEqual(["Ann"])
    expect(await names({ status: ["pending", "cancelled"] })).toEqual(["Kim"])
    expect(await names({ answer: "none" })).toEqual(["lee@client.test"])
    expect(await names({ answer: ["maybe", "yes"], status: "invited" })).toEqual(["Theo Park"])
    expect(await names({ search: "CLIENT.test" })).toEqual(["Bo", "Kim", "lee@client.test"])
    expect(await names({ search: "nobody" })).toEqual([])

    // Someone who says no to the next date is still in the series.
    const no = { bookingId: bookings[1]!.id, eventId: ids[0]!, answer: "no" as const }
    await test.api.answerBookingEvent(no, test.as("priya"))
    expect(await names({ answer: "no" })).toEqual(["Priya Shah"])
    expect((await list()).counts?.answer).toEqual({ yes: 2, no: 1, maybe: 1, none: 1 })
    vi.setSystemTime(at("2027-01-11T18:01"))
    expect(await names({ answer: "no" })).toEqual([])
    await checkEverything(test)
  })

  it("shows a host what each of them filled in, for the whole series and on a date", async () => {
    const additionalFields = z.object({ level: z.string() })
    const test = setup({ additionalFields })
    const maya = test.as("maya")
    const seriesId = (await test.api.createEvent(course, maya)).seriesId!
    const [first] = (await test.api.listEvents({ seriesId }, maya)).events
    const eventId = first!.id
    await test.api.book({ seriesId, ...typed("Bo"), additionalFields: { level: "beginner" } }, guest)
    laterOn()
    await test.api.inviteToSeries({ seriesId, people: [{ userId: "theo" }] }, maya)
    const levels = ({ attendees }: { attendees: { additionalFields: { level: string } | null }[] }) =>
      attendees.map((attendee) => attendee.additionalFields?.level ?? null)
    expect(levels(await test.api.listSeriesAttendees({ seriesId }, maya))).toEqual(["beginner", null])
    expect(levels(await test.api.listAttendees({ eventId }, maya))).toEqual(["beginner", null])
    vi.setSystemTime(at("2027-01-11T19:00"))
    const { attendees } = await test.api.listAttendees({ eventId }, maya)
    const people = [{ bookingId: attendees[0]!.bookingId!, attended: true }]
    expect(levels(await test.api.markAttendance({ eventId, attendees: people }, maya))).toEqual(["beginner"])
    const [marked] = await test.sent("attendance.marked")
    expect(marked!.data).toMatchObject({ attendees: [{ additionalFields: { level: "beginner" } }] })
  })

  it("comes a page at a time", async () => {
    const { join, list } = await open()
    for (const name of ["Ann", "Bo", "Cem", "Dee", "Eli"]) {
      await join(name)
    }
    const first = await list({ limit: 2 })
    const second = await list({ limit: 2, cursor: first.cursor! })
    const third = await list({ limit: 2, cursor: second.cursor! })
    expect([first, second, third].flatMap(({ attendees }) => attendees.map(nameOf))).toEqual([
      "Ann",
      "Bo",
      "Cem",
      "Dee",
      "Eli"
    ])
    expect([first.counts?.status.confirmed, second.counts, third.cursor]).toEqual([5, null, null])
  })

  it("says when a request ran out or the series was cancelled, also when it's over", async () => {
    const { test, maya, seriesId, ids, join, add, list } = await open({ requiresConfirmation: true, confirmWithin: 60 })
    await join("Bo")
    await add([{ userId: "theo" }])
    const status = async () => (await list()).counts!.status
    vi.setSystemTime(at("2027-01-04T09:01"))
    expect(await status()).toMatchObject({ confirmed: 1, pending: 0, declined: 1 })
    expect((await list({ status: "declined" })).attendees.map(nameOf)).toEqual(["Bo"])
    expect((await list({ status: "pending" })).attendees).toEqual([])
    vi.setSystemTime(at("2027-03-01T09:00"))
    expect((await list()).attendees.map((one) => [one.status, one.answer])).toEqual([["confirmed", "yes"]])
    vi.setSystemTime(at("2027-01-04T10:00"))
    await test.api.cancelSeries({ seriesId }, maya)
    expect(await status()).toMatchObject({ confirmed: 0, cancelled: 1, declined: 1 })
    expect((await list()).attendees).toEqual([])
    expect((await list({ status: "cancelled" })).attendees.map((one) => [one.status, one.userId])).toEqual([
      ["cancelled", "theo"]
    ])
    expect(ids.length).toBe(4)
  })

  it("is for hosts and managers, and for series that are booked as a whole", async () => {
    const { test, maya, seriesId, join } = await open({ showAttendees: true })
    await join("Bo")
    await test.api.book({ seriesId }, test.as("theo"))
    expect(await refusal(test.api.listSeriesAttendees({ seriesId }, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(test.api.listSeriesAttendees({ seriesId }, test.as("theo")))).toBe("FORBIDDEN")
    expect((await test.api.listSeriesAttendees({ seriesId }, test.as("ada"))).attendees.length).toBe(2)
    expect((await test.api.listSeriesAttendees({ seriesId })).attendees.length).toBe(2)
    const byDate = await test.api.createEvent({ ...course, bookedAsWhole: false }, maya)
    expect(await refusal(test.api.listSeriesAttendees({ seriesId: byDate.seriesId! }, maya))).toBe("CONFLICT")
    expect(await refusal(test.api.listSeriesAttendees({ seriesId: "nope" }, maya))).toBe("NOT_FOUND")
  })
})

describe("addSeriesAttendees", () => {
  it("brings a series along to the next one", async () => {
    const {
      test,
      maya,
      seriesId: february,
      ids,
      list,
      add
    } = await open({ capacity: 3, opensAt: at("2027-01-09T09:00") })
    const { seriesId: january } = await test.api.createEvent({ ...course, startTime: at("2027-01-05T18:00") }, maya)
    await test.api.book({ seriesId: january!, ...typed("Bo") }, guest)
    laterOn()
    await test.api.book({ seriesId: january!, person: { name: "Ann" } }, maya)
    laterOn()
    await test.api.book({ seriesId: january! }, test.as("theo"))
    laterOn()
    const invited = await test.api.inviteToSeries({ seriesId: january!, people: [{ email: "lee@client.test" }] }, maya)
    const key = (await test.api.getBookingKeys({ bookingIds: [invited.bookings[0]!.id] })).keys[
      invited.bookings[0]!.id
    ]!
    await test.api.answerInvitation({ bookingId: invited.bookings[0]!.id, key, answer: "yes" }, guest)
    await test.forget()

    const { attendees } = await test.api.listSeriesAttendees({ seriesId: january!, status: "confirmed" }, maya)
    const people = attendees.map(({ userId, name, email }) => (userId === null ? { name, email } : { userId }))
    const added = await add(people)
    expect(added.bookings.map(({ name, email, status }) => [name, email, status])).toEqual([
      ["Bo", "bo@client.test", "confirmed"],
      ["Ann", null, "confirmed"],
      ["Theo Park", "theo@acme.test", "confirmed"]
    ])
    expect(added.alreadyIn).toEqual([])
    expect(added.noRoom).toEqual([{ name: null, email: "lee@client.test" }])
    const sent = await test.sent("booking.confirmed")
    expect(sent.map(({ data }) => (data as { events: unknown[] }).events.length)).toEqual([4, 4, 4])
    expect((await list()).counts?.status.confirmed).toBe(3)
    await checkEverything(test)

    // Once more only finds those who can be told apart: Ann gave no address.
    await test.api.updateSeries({ seriesId: february, capacity: 10 }, maya)
    const again = await add(people)
    expect(again.bookings.map(nameOf)).toEqual(["Ann", "lee@client.test"])
    expect(again.alreadyIn).toEqual([people[0], people[2]])
    expect(ids.length).toBe(4)
    await checkEverything(test)
  })

  it("leaves the hosts, and whoever was invited or waits for a yes, as they are", async () => {
    const { test, maya, seriesId, join, add, list } = await open({ requiresConfirmation: true })
    await join("Bo")
    await test.api.inviteToSeries({ seriesId, people: [{ userId: "theo" }] }, maya)
    const people = [typed("Bo"), { userId: "theo" }, { userId: "maya" }, typed("New"), typed("New")]
    const added = await add(people)
    expect(added.bookings.map(nameOf)).toEqual(["New"])
    expect(added.alreadyIn).toEqual([people[0], people[1], people[2], people[4]])
    expect((await list()).counts?.status).toMatchObject({ confirmed: 1, pending: 1, invited: 1 })
    // Booking for someone is how a host gives them their place.
    const { booking } = await test.api.book({ seriesId, person: { userId: "theo" } }, maya)
    expect(booking).toMatchObject({ status: "confirmed", isInvited: true })
    await checkEverything(test)
  })

  it("adds people to every date that's left of a series that's booked by the date", async () => {
    const { test, maya, seriesId, ids, add, dates } = await open({ bookedAsWhole: false, capacity: 2 })
    await test.api.book({ eventId: ids[1]!, ...typed("Bo") }, guest)
    await test.api.book({ eventId: ids[2]!, ...typed("Kim") }, guest)
    await test.api.cancelEvent({ eventId: ids[3]! }, maya)
    vi.setSystemTime(at("2027-01-11T18:30"))
    await test.forget()
    const added = await add([typed("Bo"), typed("Ann"), typed("Kim"), typed("Kim")])
    // Bo has the second date, and gets the third. Then Ann would only fit in the second, which Kim still needs.
    expect(added.bookings.map(nameOf)).toEqual(["Bo", "Kim"])
    expect(added.noRoom.map(({ name }) => name)).toEqual(["Ann"])
    expect(added.alreadyIn.map(({ name }) => name)).toEqual(["Kim"])
    expect((await dates()).map(({ coming }) => coming)).toEqual([0, 2, 2])
    const sent = (await test.sent("booking.confirmed")).map(({ data }) => (data as { events: { id: string }[] }).events)
    expect(sent.map((events) => events.map(({ id }) => ids.indexOf(id)))).toEqual([[2], [1]])
    expect(await refusal(test.api.addSeriesAttendees({ seriesId, people: [] }, maya))).toBe("INVALID_INPUT")
    await checkEverything(test)
  })

  it("checks what the app's form has of each person, and says whose is wrong", async () => {
    const { test, maya, seriesId } = await open({}, { additionalFields: z.object({ level: z.enum(["new", "some"]) }) })
    const people = [
      { ...typed("Bo"), additionalFields: { level: "new" }, timeZone: "Europe/Paris" },
      { ...typed("Ann"), additionalFields: { level: "none" } },
      { userId: "theo" }
    ]
    const add = async (some: readonly object[]) =>
      test.api.addSeriesAttendees({ seriesId, people: some as People }, maya)
    const refused = await add(people).catch((error: unknown) => error)
    expect(refused).toMatchObject({
      code: "INVALID_INPUT",
      issues: [{ path: ["people", 1, "additionalFields", "level"] }]
    })
    const { bookings } = await add([people[0]!, people[2]!])
    expect(bookings.map(({ additionalFields, timeZone }) => [additionalFields, timeZone])).toEqual([
      [{ level: "new" }, "Europe/Paris"],
      [null, null]
    ])
    const nobody = await add([{ name: null, email: null }]).catch((error: unknown) => error)
    expect(nobody).toMatchObject({ code: "INVALID_INPUT" })
    const stranger = await add([{ userId: "gus" }]).catch((error: unknown) => error)
    expect(stranger).toMatchObject({ code: "INVALID_INPUT", issues: [{ path: ["people", 0] }] })
  })

  it("is for hosts and managers, while there are dates left", async () => {
    const { test, maya, seriesId, join, add } = await open()
    await join("Bo")
    expect(await refusal(add([typed("Kim")], guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(add([typed("Kim")], test.as("theo")))).toBe("FORBIDDEN")
    vi.setSystemTime(at("2027-02-01T18:00"))
    expect(await refusal(add([typed("Kim")]))).toBe("CLOSED")
    vi.setSystemTime(at("2027-01-04T08:00"))
    await test.api.cancelSeries({ seriesId }, maya)
    expect(await refusal(add([typed("Kim")]))).toBe("CONFLICT")
  })

  it("asks the app first, and runs once for each list", async () => {
    const asked: string[] = []
    const { test, add } = await open(
      {},
      {
        hooks: {
          before: {
            addSeriesAttendees: async ({ input, series }) => {
              asked.push(`${input.people.length} to ${series.title}`)
              return { ...input, people: input.people.slice(0, 1) }
            }
          }
        }
      }
    )
    const { bookings } = await add([typed("Bo"), typed("Kim")])
    expect(asked).toEqual(["2 to Epee, level 1"])
    expect(bookings.map(nameOf)).toEqual(["Bo"])
    await checkEverything(test)
  })

  it("fits in one request on Cloudflare D1, and says how many people do", async () => {
    const { test, seriesId, add, maya } = await open({ capacity: null, recurrence: "FREQ=WEEKLY;COUNT=10" })
    const counted = limitQueries(test.database)
    const many = (count: number, from = 0) => Array.from({ length: count }, (_, index) => typed(`Guest${from + index}`))
    const { result } = await counted(async () => add(many(100)))
    expect(result.bookings.length).toBe(100)
    await checkEverything(test)
    await counted(async () => test.api.listSeriesAttendees({ seriesId, limit: 100 }, maya))
    await test.api.updateSeries({ seriesId, recurrence: "FREQ=WEEKLY;COUNT=60" }, maya)
    const tooMany = await add(many(100, 100)).catch((error: unknown) => error)
    expect(tooMany).toMatchObject({ code: "INVALID_INPUT", issues: [{ path: ["people"] }] })
  })
})
