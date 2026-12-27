// Changing all of a series, or its dates from one on, and telling everyone in them once.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  at,
  giveHours,
  guest,
  hostedBy,
  limitQueries,
  openForBooking,
  refusal,
  setup,
  stopTheClock,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]
type Update = Omit<Parameters<TestApp["api"]["updateSeries"]>[0], "seriesId">
type Told = { bookingId: string; name: string; status: string; eventIds: string[]; previousStatus?: string }
type AboutSeries = {
  series: { id: string; lastStartTime: string }
  eventIds: string[]
  people: Told[]
  changed: string[]
  events: { id: string; startTime: string; previousStartTime: string; changed: string[] }[]
}

const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

/** A series on Tuesdays and Thursdays at 18:00, from 5 January on, for 4 weeks. */
const evenings: NewEvent = {
  title: "Epee for beginners",
  startTime: at("2027-01-05T18:00"),
  durationMinutes: 90,
  timeZone: "UTC",
  recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=8",
  isPublic: true,
  capacity: 30
}

async function open(
  input: Partial<NewEvent> = {},
  options: Parameters<typeof setup>[0] = {},
  extra: Parameters<typeof setup>[1] = {}
) {
  const test = setup(options, extra) as TestApp
  const maya = test.as("maya")
  const seriesId = (await test.api.createEvent({ ...evenings, ...input }, maya)).seriesId!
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
    joinDate: async (index: number, name: string) => test.api.book({ eventId: ids[index]!, ...typed(name) }, guest),
    update: async (input: Update, as: object = maya) => test.api.updateSeries({ seriesId, ...input }, as),
    /** What was sent about the series, by type. */
    told: async (type: string) => (await test.sent(type)).map(({ data }) => data as AboutSeries),
    starts: async () => (await dates()).map(({ startTime }) => startTime.toISOString().slice(5, 16))
  }
}

/** What a message says changed on each date. */
const changedOn = ([message]: AboutSeries[]) => message?.events.map(({ id, changed }) => [id, changed.join(", ")])

const issuesOf = async (call: Promise<unknown>) =>
  call.then(
    () => [],
    (error: { issues?: { path?: unknown }[] }) => error.issues?.map(({ path }) => path)
  )

describe("changing a series", () => {
  it("starts at 1:30 on the night the clocks jump from midnight to 1:00", async () => {
    const { update, starts } = await open({
      startTime: "2027-04-30T01:30",
      timeZone: "Africa/Cairo",
      recurrence: "FREQ=DAILY;COUNT=3"
    })
    const nights = ["04-29T22:30", "04-30T22:30", "05-01T22:30"]
    expect(await starts()).toEqual(nights)
    await update({ startTime: "2027-04-30T02:00" })
    await update({ startTime: "2027-04-30T01:30" })
    expect(await starts()).toEqual(nights)
  })

  it("keeps a date with the people in it when it has no such time, as soon as the clocks have jumped", async () => {
    const { test, maya, ids, starts, join, update } = await open({
      startTime: "2027-03-27T20:00",
      timeZone: "Europe/London",
      recurrence: "FREQ=DAILY;COUNT=3"
    })
    await join("Bo")
    // At 1:00 on the 28th it's 2:00 there.
    await update({ startTime: "2027-03-27T01:30" })
    expect(await starts()).toEqual(["03-27T01:30", "03-28T01:30", "03-29T00:30"])
    const { attendees } = await test.api.listAttendees({ eventId: ids[1]! }, maya)
    expect(attendees).toMatchObject([{ name: "Bo", status: "confirmed" }])
    const { series } = await update({ startTime: "2027-03-27T20:00" })
    expect(series.recurrence).toBe("FREQ=DAILY;COUNT=3")
    expect(await starts()).toEqual(["03-27T20:00", "03-28T19:00", "03-29T19:00"])
    await checkEverything(test)
  })

  it("starts at the second of two times that are both 1:30, when a host picks that one", async () => {
    // The clocks go back from 2:00 to 1:00 on 31 October.
    const second = "2027-10-31T01:30:00Z"
    const { test, maya, seriesId, ids, starts, update } = await open({
      startTime: second,
      timeZone: "Europe/London",
      recurrence: "FREQ=DAILY;COUNT=3"
    })
    const nights = ["10-31T01:30", "11-01T01:30", "11-02T01:30"]
    expect(await starts()).toEqual(nights)
    await update({ title: "Night fencing", fromEventId: ids[0]! })
    await update({ startTime: "2027-10-31T03:00", fromEventId: ids[0]! })
    expect(await starts()).toEqual(["10-31T03:00", "11-01T03:00", "11-02T03:00"])
    await update({ startTime: second })
    expect(await starts()).toEqual(nights)
    await update({ startTime: "2027-10-31T00:30:00Z", fromEventId: ids[0]! })
    expect(await starts()).toEqual(["10-31T00:30", ...nights.slice(1)])
    await update({ startTime: second, fromEventId: ids[0]! })
    expect(await starts()).toEqual(nights)
    const { series } = await test.api.getSeries({ seriesId }, maya)
    expect(series).toMatchObject({ recurrence: "FREQ=DAILY;COUNT=3", startTime: new Date(second) })
    await checkEverything(test)
  })

  it("lets everyone cancel late once a host has moved it, until they say yes to the new time", async () => {
    const { test, ids, join, joinDate, update } = await open({ minimumCancellationNotice: 14 * 24 * 60 })
    const bo = await join("Bo")
    const cancel = async (one: typeof bo) =>
      test.api.cancelBookingEvent({ bookingId: one.booking.id, key: one.key!, eventId: ids[0]! }, guest)
    await update({ title: "Epee" })
    expect(await refusal(cancel(bo))).toBe("CLOSED")
    await update({ startTime: "2027-01-05T19:00" })
    const late = await joinDate(0, "Lee")
    expect(await refusal(cancel(late))).toBe("CLOSED")
    const own = { bookingId: bo.booking.id, key: bo.key! }
    expect((await test.api.getBooking(own, guest)).events[0]?.canCancel).toBe(true)
    await test.api.answerBookingEvent({ ...own, eventId: ids[0]!, answer: "yes" }, guest)
    expect(await refusal(cancel(bo))).toBe("CLOSED")
    const { events } = await test.api.cancelBookingEvent({ ...own, eventId: ids[1]! }, guest)
    expect(events[1]?.status).toBe("cancelled")
  })

  it("says what a host has on, but not what the same change takes away", async () => {
    const { test, maya, ids, update } = await open({
      recurrence: "FREQ=DAILY;COUNT=4",
      startTime: "2027-01-05T18:00"
    })
    const ada = test.as("ada")
    await update({ hosts: hostedBy("maya", "theo") }, ada)
    // The last date is at the same time as the first one, which is the only one that theo stays with.
    await test.api.updateEvent({ eventId: ids[3]!, startTime: "2027-01-05T18:30" }, ada)
    await test.api.updateEvent({ eventId: ids[0]!, hosts: hostedBy("maya", "theo", "ada") }, ada)
    const { overlaps } = await update({ durationMinutes: 60, hosts: hostedBy("maya") }, ada)
    expect(overlaps).toMatchObject([{ userId: "maya", eventId: ids[0], forEventId: ids[3] }])
    const ended = await update({ durationMinutes: 45, recurrence: "FREQ=DAILY;COUNT=3" }, maya)
    expect(ended.overlaps).toEqual([])
  })

  it("keeps the days of dates that were planned by another clock", async () => {
    const { dates, ids, update } = await open({
      startTime: "2027-01-05T18:00",
      timeZone: "Europe/London",
      recurrence: "FREQ=WEEKLY;COUNT=4"
    })
    // The last two are in Cairo, and then all of them are at midnight there, which is still the day before in London.
    await update({ fromEventId: ids[2]!, timeZone: "Africa/Cairo" })
    await update({ startTime: "2027-01-06T00:00" })
    await update({ startTime: "2027-01-06T12:00" })
    const events = await dates()
    expect(events.map(({ timeZone }) => timeZone)).toEqual(ids.map(() => "Africa/Cairo"))
    expect(events.map(({ startTime }) => startTime.toISOString())).toEqual([
      "2027-01-06T10:00:00.000Z",
      "2027-01-13T10:00:00.000Z",
      "2027-01-20T10:00:00.000Z",
      "2027-01-27T10:00:00.000Z"
    ])
  })

  it("reaches every date that's ahead, and tells everyone once", async () => {
    const { test, ids, dates, join, joinDate, update } = await open()
    const all = await join("Ann")
    const one = await joinDate(2, "Ben")
    await test.goTo(at("2027-01-08T09:00"))
    await test.forget()
    const { series, viewer, overlaps } = await update({ title: "Epee", location: "Hall 2", reason: "A bigger room" })
    expect(series).toMatchObject({ title: "Epee", location: "Hall 2", startTime: at("2027-01-05T18:00") })
    expect(viewer).toMatchObject({ role: "host", canManage: true })
    expect(overlaps).toEqual([])
    const events = await dates()
    expect(events.map(({ title }) => title)).toEqual([
      "Epee for beginners",
      "Epee for beginners",
      ...Array.from({ length: 6 }, () => "Epee")
    ])
    const ahead = ids.slice(2)
    expect(await test.sent()).toMatchObject([
      {
        type: "series.updated",
        author: { type: "user", userId: "maya" },
        data: {
          series: { id: series.id, title: "Epee" },
          events: ahead.map((id) => ({
            id,
            changed: ["title", "location"],
            resourceIds: [],
            previousResourceIds: null
          })),
          changed: ["location", "title"],
          reason: "A bigger room",
          previousLocation: null,
          addedHosts: [],
          removedHosts: [],
          people: expect.toSatisfy((people: Told[]) => people.length === 2)
        }
      }
    ])
    const [{ people }] = (await test.sent()).map(({ data }) => data as AboutSeries) as [AboutSeries]
    expect(people.find(({ name }) => name === "Ann")).toMatchObject({
      bookingId: all.booking.id,
      status: "confirmed",
      canCancel: true,
      eventIds: ahead
    })
    expect(people.find(({ name }) => name === "Ben")).toMatchObject({
      bookingId: one.booking.id,
      eventIds: [ids[2]]
    })
    await checkEverything(test)
  })

  it("reaches one date and the later ones, and the dates that are added after", async () => {
    const { test, maya, ids, seriesId, dates, update, told } = await open({ recurrence: "FREQ=WEEKLY;BYDAY=TU" })
    const { series } = await update({ fromEventId: ids[2]!, location: "Hall 2", capacity: 5 })
    expect(series).toMatchObject({ location: "Hall 2", capacity: 5 })
    expect((await dates()).slice(0, 4).map(({ location }) => location)).toEqual([null, null, "Hall 2", "Hall 2"])
    expect(changedOn(await told("series.updated"))).toEqual(ids.slice(2).map((id) => [id, "location, capacity"]))
    await test.goTo(at("2027-01-20T09:00"))
    const { events } = await test.api.listEvents({ seriesId, direction: "desc", limit: 1 }, maya)
    expect(ids).not.toContain(events[0]?.id)
    expect(events[0]).toMatchObject({ location: "Hall 2", capacity: 5 })
    await checkEverything(test)
  })

  it("leaves alone what was changed on one date", async () => {
    const { test, maya, ids, dates, update, told } = await open()
    await test.api.updateEvent({ eventId: ids[1]!, location: "The big hall", title: "Epee open day" }, maya)
    await test.api.cancelEvent({ eventId: ids[3]!, reason: "Snow" }, maya)
    await test.forget()
    await update({ location: "Hall 2", description: "Bring a glove." })
    const events = await dates()
    expect(events.slice(0, 4).map(({ location }) => location)).toEqual(["Hall 2", "The big hall", "Hall 2", "Hall 2"])
    expect(events.every(({ description }) => description === "Bring a glove.")).toBe(true)
    // It stays cancelled, for the same reason, and nobody hears about it.
    const { event } = await test.api.getEvent({ eventId: ids[3]! }, maya)
    expect(event).toMatchObject({ status: "cancelled", reason: "Snow" })
    // Each date says what's new on it: the second one is where it was.
    expect(changedOn(await told("series.updated"))).toEqual(
      [0, 1, 2, 4, 5, 6, 7].map((index) => [ids[index], index === 1 ? "description" : "description, location"])
    )
    await checkEverything(test)
  })

  it("reaches a date again once it's the same as the series", async () => {
    const { test, maya, ids, dates, update } = await open()
    const eventId = ids[1]!
    await test.api.updateEvent({ eventId, location: "Hall 2" }, maya)
    await update({ location: "Hall 2" })
    await update({ location: "Hall 3" })
    expect((await dates()).map(({ location }) => location)).toEqual(ids.map(() => "Hall 3"))
    await checkEverything(test)
  })

  it("says nothing when nothing changes", async () => {
    const { test, update, told } = await open()
    const before = await update({ title: "Epee for beginners", durationMinutes: 90 })
    expect(before.series.updatedAt).toEqual(before.series.createdAt)
    expect(await test.sent()).toEqual([])
    expect(await told("series.updated")).toEqual([])
    await checkEverything(test)
  })

  it("is for its hosts and managers, and asks the app's hook", async () => {
    const asked = vi.fn<(title: string) => void>()
    const { test, join, update } = await open(
      {},
      {
        hooks: {
          before: {
            updateSeries: ({ input, series }) => {
              asked(series.title)
              return { ...input, title: `${input.title}!` }
            }
          }
        }
      }
    )
    await join("Ann")
    expect((await update({ title: "Epee" })).series.title).toBe("Epee!")
    expect(asked).toHaveBeenCalledWith("Epee for beginners")
    expect(await refusal(update({ title: "Mine" }, test.as("theo")))).toBe("FORBIDDEN")
    expect(await refusal(update({ title: "Mine" }, guest))).toBe("UNAUTHENTICATED")
    expect((await update({ title: "Ours" }, test.as("ada"))).viewer).toMatchObject({ role: null, canManage: true })
    expect(await refusal(test.api.updateSeries({ seriesId: "nope", title: "Mine" }, test.as("ada")))).toBe("NOT_FOUND")
  })

  it("needs a date that's ahead, and one of its own", async () => {
    const { test, maya, ids, update } = await open()
    const { event } = await test.api.createEvent({ ...evenings, recurrence: undefined }, maya)
    expect(await refusal(update({ title: "Epee", fromEventId: event.id }))).toBe("NOT_FOUND")
    await test.goTo(at("2027-01-06T09:00"))
    expect(await refusal(update({ title: "Epee", fromEventId: ids[0]! }))).toBe("CLOSED")
    await test.goTo(at("2027-02-06T09:00"))
    expect(await refusal(update({ title: "Epee" }))).toBe("CLOSED")
  })
})

describe("moving a series", () => {
  it("goes to other days with everyone in it, and its rule follows", async () => {
    const { test, maya, ids, dates, join, update, told, starts } = await open()
    const { booking, key } = await join("Ann")
    await test.forget()
    // From Tuesdays and Thursdays to Mondays and Wednesdays, an hour later.
    const { series } = await update({
      startTime: "2027-01-11T19:00",
      fromEventId: ids[2]!,
      reason: "The hall is taken"
    })
    expect(series).toMatchObject({
      recurrence: "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6",
      startTime: at("2027-01-11T19:00"),
      firstStartTime: at("2027-01-05T18:00"),
      lastStartTime: at("2027-01-27T19:00")
    })
    expect(await starts()).toEqual([
      "01-05T18:00",
      "01-07T18:00",
      "01-11T19:00",
      "01-13T19:00",
      "01-18T19:00",
      "01-20T19:00",
      "01-25T19:00",
      "01-27T19:00"
    ])
    const events = await dates()
    expect(events.every(({ startTime, originalStartTime }) => +startTime === +originalStartTime!)).toBe(true)
    const [updated] = await told("series.updated")
    expect(updated).toMatchObject({ changed: ["recurrence", "startTime"] })
    expect(changedOn([updated!])).toEqual(ids.slice(2).map((id) => [id, "startTime"]))
    const sent = await test.sent()
    expect(sent.map(({ type }) => type)).toEqual(["series.updated", "series.rescheduled"])
    expect(sent[1]?.data).toMatchObject({
      reason: "The hall is taken",
      rescheduledBy: { type: "user", userId: "maya", name: "Maya Chen" },
      people: [{ bookingId: booking.id, eventIds: ids.slice(2) }]
    })
    expect((await told("series.rescheduled"))[0]?.events[0]).toEqual({
      id: ids[2],
      startTime: "2027-01-11T19:00:00.000Z",
      endTime: "2027-01-11T20:30:00.000Z",
      previousStartTime: "2027-01-12T18:00:00.000Z",
      previousEndTime: "2027-01-12T19:30:00.000Z"
    })
    const own = await test.api.getBooking({ bookingId: booking.id, key: key! }, guest)
    expect(own.events[2]).toMatchObject({ startTime: at("2027-01-11T19:00"), reason: "The hall is taken" })
    expect((await test.api.getEvent({ eventId: ids[0]! }, maya)).event.startTime).toEqual(at("2027-01-05T18:00"))
    await checkEverything(test)
  })

  it("leaves a date where someone moved it, and says where it was planned now", async () => {
    const { test, maya, ids, dates, update, told } = await open()
    await test.api.updateEvent({ eventId: ids[1]!, startTime: at("2027-01-08T10:00") }, maya)
    await test.forget()
    await update({ startTime: at("2027-01-05T17:00") })
    const events = await dates()
    const moved = events.find(({ id }) => id === ids[1])
    expect(moved).toMatchObject({ startTime: at("2027-01-08T10:00"), originalStartTime: at("2027-01-07T17:00") })
    expect(events[2]).toMatchObject({ startTime: at("2027-01-12T17:00"), originalStartTime: at("2027-01-12T17:00") })
    const [{ events: told1 }] = (await told("series.rescheduled")) as [AboutSeries]
    expect(told1.map(({ id }) => id)).toEqual(ids.filter((id) => id !== ids[1]))
    await checkEverything(test)
  })

  it("moves the dates that were cancelled too, without telling anyone", async () => {
    const { test, maya, ids, join, update, told } = await open()
    await join("Ann")
    await test.api.cancelEvent({ eventId: ids[1]! }, maya)
    await test.forget()
    await update({ startTime: at("2027-01-05T17:00") })
    const { event } = await test.api.getEvent({ eventId: ids[1]! }, maya)
    expect(event).toMatchObject({ status: "cancelled", startTime: at("2027-01-07T17:00") })
    expect((await told("series.rescheduled"))[0]?.people[0]?.eventIds).toEqual(ids.filter((id) => id !== ids[1]))
    await checkEverything(test)
    // It comes back at the new time, with Ann in it.
    const back = await test.api.updateEvent({ eventId: ids[1]!, status: "scheduled" }, maya)
    expect(back.event).toMatchObject({ startTime: at("2027-01-07T17:00"), seatsLeft: 29 })
    await checkEverything(test)
  })

  it("can last longer, apart from a date with a length of its own", async () => {
    const { test, maya, ids, dates, join, update } = await open()
    await join("Ann")
    await test.api.updateEvent({ eventId: ids[1]!, durationMinutes: 180 }, maya)
    await test.forget()
    expect((await update({ durationMinutes: 60 })).series.durationMinutes).toBe(60)
    const lengths = (await dates()).map(({ startTime, endTime }) => (+endTime - +startTime) / 60_000)
    expect(lengths).toEqual([60, 180, 60, 60, 60, 60, 60, 60])
    const [updated, later] = (await test.sent()).map(({ data }) => data as AboutSeries)
    expect(updated?.changed).toEqual(["durationMinutes"])
    expect(later?.events).toHaveLength(7)
    await checkEverything(test)
  })

  it("stays at the same moment on its first date in another time zone", async () => {
    const { test, dates, update } = await open({
      startTime: at("2027-03-10T23:00"),
      timeZone: "America/New_York",
      recurrence: "FREQ=WEEKLY;COUNT=3"
    })
    const { series } = await update({ timeZone: "Europe/London" })
    // 18:00 in New York is 23:00 in London, until the clocks change there on 14 March.
    expect(series).toMatchObject({ timeZone: "Europe/London", startTime: at("2027-03-10T23:00") })
    const events = await dates()
    expect(events.map(({ startTime }) => startTime)).toEqual([
      at("2027-03-10T23:00"),
      at("2027-03-17T23:00"),
      at("2027-03-24T23:00")
    ])
    expect(events.every(({ timeZone }) => timeZone === "Europe/London")).toBe(true)
    await checkEverything(test)
  })

  it("can only change the time of day when it goes by the month", async () => {
    const { test, starts, update } = await open({ recurrence: "FREQ=MONTHLY;BYDAY=1TU;COUNT=3" })
    expect(await issuesOf(update({ startTime: at("2027-01-06T18:00") }))).toEqual([["startTime"]])
    await update({ startTime: at("2027-01-05T09:00") })
    expect(await starts()).toEqual(["01-05T09:00", "02-02T09:00", "03-02T09:00"])
    await checkEverything(test)
  })

  it("goes on at the new days when it has no end", async () => {
    const { test, maya, seriesId, ids, update } = await open({ recurrence: "FREQ=WEEKLY" })
    await update({ startTime: at("2027-01-13T18:00"), fromEventId: ids[1]! })
    await test.goTo(at("2027-01-27T09:00"))
    const { events } = await test.api.listEvents({ seriesId, direction: "desc", limit: 3 }, maya)
    expect(events.map(({ startTime }) => startTime)).toEqual([
      at("2028-01-26T18:00"),
      at("2028-01-19T18:00"),
      at("2028-01-12T18:00")
    ])
    await checkEverything(test)
  })

  it("has to be ahead, and at a time that exists", async () => {
    const { update } = await open({ timeZone: "Europe/London" })
    expect(await refusal(update({ startTime: at("2027-01-03T18:00") }))).toBe("CLOSED")
    expect(await issuesOf(update({ startTime: "2027-03-28T01:30" }))).toEqual([["startTime"]])
  })

  it("has no first date to go by when each was moved alone", async () => {
    const { test, maya, ids, update } = await open({ recurrence: "FREQ=WEEKLY;COUNT=2" })
    for (const [index, eventId] of ids.entries()) {
      await test.api.updateEvent({ eventId, startTime: at(`2027-01-2${index}T10:00`) }, maya)
    }
    // The rule still gives both of its days, so they move, and the dates stay where they are.
    const { series } = await update({ startTime: at("2027-01-06T18:00") })
    expect(series).toMatchObject({ startTime: at("2027-01-06T18:00"), firstStartTime: at("2027-01-20T10:00") })
    await test.goTo(at("2027-01-19T10:00"))
    expect(await refusal(update({ startTime: at("2027-01-21T18:00") }))).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("gives people who waited for a yes their place", async () => {
    const { test, maya, ids, join, joinDate, update } = await open({ requiresConfirmation: true })
    const { booking } = await join("Ann")
    const later = await joinDate(4, "Ben")
    await test.api.answerRequest(
      { bookingId: later.booking.id, requestId: later.booking.requestId!, status: "confirmed" },
      maya
    )
    await test.forget()
    await update({ startTime: at("2027-01-05T17:00") })
    const sent = await test.sent()
    expect(sent.map(({ type }) => type)).toEqual(["series.updated", "series.rescheduled", "booking.confirmed"])
    expect(sent[2]?.data).toMatchObject({
      booking: { id: booking.id, status: "confirmed" },
      events: ids.map((id) => ({ id, status: "confirmed", previousStatus: "pending" })),
      people: [{ name: "Ann" }]
    })
    await checkEverything(test)
  })

  it("says what's in the way, and refuses nothing", async () => {
    const { test, maya, ids, update } = await open()
    const lesson = async (startTime: Date, title: string) =>
      (await test.api.createEvent({ title, startTime, durationMinutes: 60, timeZone: "UTC" }, maya)).event.id
    const lessons = [
      await lesson(at("2027-01-14T10:30"), "Lesson"),
      // At the old time of one date.
      await lesson(at("2027-01-21T18:30"), "Another lesson")
    ]
    await test.api.updateEvent({ eventId: ids[7]!, startTime: at("2027-01-19T10:15") }, maya)
    const { overlaps } = await update({ startTime: at("2027-01-05T10:00") })
    expect(overlaps).toMatchObject([
      { userId: "maya", eventId: lessons[0], title: "Lesson", forEventId: ids[3] },
      { userId: "maya", eventId: ids[7], title: "Epee for beginners", forEventId: ids[4] }
    ])
    await checkEverything(test, { all: new Set(), over: new Set([ids[3]!, ids[4]!]) })
  })
})

describe("another end", () => {
  it("adds dates, and tells people about them", async () => {
    const { test, ids, dates, join, update, told } = await open()
    await join("Ann")
    await test.forget()
    const { series } = await update({ recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=10" })
    expect(series).toMatchObject({
      recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=10",
      lastStartTime: at("2027-02-04T18:00")
    })
    const added = (await dates()).slice(8)
    expect(added.map(({ startTime }) => startTime)).toEqual([at("2027-02-02T18:00"), at("2027-02-04T18:00")])
    expect((await test.sent()).map(({ type }) => type)).toEqual(["series.updated", "series.extended"])
    const [updated] = await told("series.updated")
    expect(updated).toMatchObject({ changed: ["recurrence"] })
    // It's about every date that's left, and nothing is new on any of them.
    expect(changedOn([updated!])).toEqual(ids.map((id) => [id, ""]))
    expect((await told("series.extended"))[0]).toMatchObject({
      eventIds: added.map(({ id }) => id),
      series: { lastStartTime: "2027-02-04T18:00:00.000Z" },
      people: []
    })
    await checkEverything(test)
  })

  it("cancels the dates that are past it, also one that was moved", async () => {
    const { test, maya, ids, dates, join, joinDate, update, told } = await open()
    const all = await join("Ann")
    await joinDate(7, "Ben")
    await test.api.updateEvent({ eventId: ids[6]!, startTime: at("2027-01-14T10:00") }, maya)
    await test.forget()
    const { series } = await update({ recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270119", reason: "Exams" })
    expect(series).toMatchObject({ lastStartTime: at("2027-01-19T18:00") })
    expect((await dates()).filter(({ status }) => status === "scheduled")).toHaveLength(5)
    const [cancelled] = await told("series.cancelled")
    expect(cancelled).toMatchObject({ eventIds: [ids[6], ids[5], ids[7]], reason: "Exams" })
    expect(cancelled?.people).toHaveLength(2)
    expect(cancelled?.people.find(({ name }) => name === "Ann")).toMatchObject({
      bookingId: all.booking.id,
      previousStatus: "confirmed",
      status: "cancelled",
      eventIds: [ids[6], ids[5], ids[7]]
    })
    expect((await told("series.updated"))[0]?.people).toMatchObject([{ name: "Ann", eventIds: ids.slice(0, 5) }])
    await checkEverything(test)
    // Later it goes on after all, with new dates.
    await update({ recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=6" })
    expect((await dates()).map(({ id }) => id)).not.toContain(ids[5])
    expect((await test.api.getSeries({ seriesId: series.id }, maya)).series.lastStartTime).toEqual(
      at("2027-01-21T18:00")
    )
    await checkEverything(test)
  })

  it("can be none, and go on as time passes", async () => {
    const { test, maya, seriesId, dates, update } = await open({ recurrence: "FREQ=WEEKLY;COUNT=3" })
    const { series } = await update({ recurrence: "FREQ=WEEKLY" })
    expect(series).toMatchObject({ recurrence: "FREQ=WEEKLY", lastStartTime: at("2028-01-04T18:00") })
    await test.goTo(at("2027-01-19T00:00"))
    const { events } = await test.api.listEvents({ seriesId, direction: "desc", limit: 1 }, maya)
    expect(events[0]?.startTime).toEqual(at("2028-01-18T18:00"))
    // And end again, which leaves nothing to add.
    await update({ recurrence: "FREQ=WEEKLY;UNTIL=20270201" })
    await test.goTo(at("2027-03-19T00:00"))
    expect((await dates()).filter(({ status }) => status === "scheduled")).toHaveLength(4)
    await checkEverything(test)
  })

  it("goes together with a move, and either rule's days", async () => {
    const { test, starts, update } = await open({ recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=3" })
    await update({ startTime: at("2027-01-06T18:00"), recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=4" })
    expect(await starts()).toEqual(["01-06T18:00", "01-13T18:00", "01-20T18:00", "01-27T18:00"])
    await update({ startTime: at("2027-01-07T18:00"), recurrence: "FREQ=WEEKLY;BYDAY=TH;COUNT=2" })
    expect((await starts()).slice(0, 2)).toEqual(["01-07T18:00", "01-14T18:00"])
    await checkEverything(test)
  })

  it("can't be other days", async () => {
    const { update } = await open()
    expect(await issuesOf(update({ recurrence: "FREQ=WEEKLY;BYDAY=MO,FR" }))).toEqual([["recurrence"]])
    expect(await issuesOf(update({ recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;INTERVAL=2" }))).toEqual([["recurrence"]])
    expect(await issuesOf(update({ recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=366" }))).toEqual([["recurrence"]])
  })
})

describe("who hosts a series", () => {
  it("changes on every date, apart from one with a stand-in", async () => {
    const { test, maya, ids, dates, join, update, told } = await open()
    const ada = test.as("ada")
    await join("Ann")
    await test.api.updateEvent({ eventId: ids[1]!, hosts: hostedBy("priya") }, ada)
    await test.forget()
    const { series } = await update({ hosts: hostedBy("theo"), fromEventId: ids[1]!, reason: "On leave" }, ada)
    expect(series.hosts.map(({ userId }) => userId)).toEqual(["theo"])
    expect((await dates()).slice(0, 4).map(({ hosts }) => hosts.map(({ userId }) => userId))).toEqual([
      ["maya"],
      ["priya"],
      ["theo"],
      ["theo"]
    ])
    expect((await told("series.updated"))[0]).toMatchObject({
      events: ids.slice(2).map((id) => ({ id, changed: ["hosts"] })),
      changed: ["hosts"],
      addedHosts: [{ userId: "theo" }],
      removedHosts: [{ userId: "maya" }],
      people: [{ name: "Ann" }]
    })
    // She hosted it, and still hosts its first date.
    expect(await refusal(update({ title: "Mine" }, maya))).toBe("FORBIDDEN")
    // And back again, on the rows they had.
    await update({ hosts: hostedBy("maya", "theo") }, ada)
    expect((await dates()).slice(0, 3).map(({ hosts }) => hosts.length)).toEqual([2, 1, 2])
    await checkEverything(test)
  })

  it("takes someone who can manage it with them, and members", async () => {
    const { test, seriesId, update } = await open()
    expect(await refusal(update({ hosts: hostedBy("maya", "theo") }))).toBe("FORBIDDEN")
    expect(await issuesOf(update({ hosts: hostedBy("maya", "gus") }, test.as("ada")))).toEqual([["hosts"]])
    // Someone can take themselves off, and then it isn't theirs to change.
    await update({ hosts: hostedBy("maya", "theo") }, test.as("ada"))
    const { viewer, series } = await update({ hosts: hostedBy("theo") })
    expect(series.hosts.map(({ userId }) => userId)).toEqual(["theo"])
    expect(viewer).toMatchObject({ role: null, canManage: false })
    expect((await test.api.getSeries({ seriesId }, test.as("theo"))).viewer.role).toBe("host")
    await checkEverything(test)
  })

  it("says what the new ones have on already", async () => {
    const { test, ids, update } = await open()
    const { event } = await test.api.createEvent(
      { title: "Lesson", startTime: at("2027-01-12T18:30"), durationMinutes: 30, timeZone: "UTC" },
      test.as("theo")
    )
    const { overlaps } = await update({ hosts: hostedBy("maya", "theo") }, test.as("ada"))
    expect(overlaps).toMatchObject([{ userId: "theo", eventId: event.id, forEventId: ids[2] }])
    await checkEverything(test, { all: new Set(), over: new Set([ids[2]!]) })
  })
})

describe("appointments that repeat", () => {
  const nine = at("2027-01-05T09:00")

  async function openWeekly() {
    const test = setup() as TestApp
    const { id: eventTypeId } = await openForBooking(test, { recurrence: "FREQ=WEEKLY", maxOccurrences: 5 })
    const booked = await test.api.book({ eventTypeId, startTime: nine, recurrenceCount: 4, ...typed("Ann") }, guest)
    const { event } = await test.api.getEvent({ eventId: booked.events[0]!.id }, test.as("maya"))
    await test.forget()
    return { test, booked, seriesId: event.seriesId!, maya: test.as("maya") }
  }

  it("move together when their host moves them", async () => {
    const { test, booked, seriesId, maya } = await openWeekly()
    await test.api
      .updateSeries({ seriesId, startTime: at("2027-01-06T20:00"), fromEventId: booked.events[1]!.id }, maya)
      .catch(() => null)
    await test.api.updateSeries(
      { seriesId, startTime: at("2027-01-13T20:00"), fromEventId: booked.events[1]!.id },
      maya
    )
    const { events } = await test.api.getBooking({ bookingId: booked.booking.id, key: booked.key! }, guest)
    expect(events.map(({ startTime }) => startTime)).toEqual([
      nine,
      at("2027-01-13T20:00"),
      at("2027-01-20T20:00"),
      at("2027-01-27T20:00")
    ])
    await checkEverything(test)
  })

  it("don't get more dates this way", async () => {
    const { test, seriesId, maya } = await openWeekly()
    expect(await issuesOf(test.api.updateSeries({ seriesId, recurrence: "FREQ=WEEKLY;COUNT=5" }, maya))).toEqual([
      ["recurrence"]
    ])
  })

  it("go to another host, whose turn it counts for", async () => {
    const { test, seriesId } = await openWeekly()
    await giveHours(test, ["theo"])
    await test.api.updateSeries({ seriesId, hosts: hostedBy("theo") })
    const { events } = await test.api.listEvents({ seriesId }, test.as("theo"))
    expect(events.map(({ hosts }) => hosts.map(({ userId }) => userId))).toEqual(events.map(() => ["theo"]))
    await checkEverything(test)
  })
})

describe("a series with very many people", () => {
  const names = Array.from({ length: 7 }, (_, index) => `Guest${index}`)

  it("is told a part at a time, and nobody twice", async () => {
    const { test, ids, join, joinDate, update, told } = await open({}, { limits: { rowsPerChange: 20 } })
    const booked = []
    for (const name of names) {
      booked.push(await join(name))
    }
    booked.push(await joinDate(3, "Ben"))
    await test.forget()
    await update({ startTime: at("2027-01-05T17:00") })
    const parts = await told("series.rescheduled")
    expect(parts.length).toBeGreaterThan(2)
    expect(new Set(parts.map(({ events }) => events.length))).toEqual(new Set([8]))
    const people = parts.flatMap((part) => part.people)
    expect(people.map(({ bookingId }) => bookingId).sort()).toEqual(booked.map(({ booking }) => booking.id).sort())
    expect(people.find(({ name }) => name === "Ben")?.eventIds).toEqual([ids[3]])
    expect(people.filter(({ eventIds }) => eventIds.length === 8)).toHaveLength(7)
    await checkEverything(test)
  })

  it("goes on with whoever is still in it", async () => {
    let meanwhile: (() => Promise<unknown>) | null = null
    const { test, maya, ids, join, joinDate, update, told } = await open(
      {},
      { limits: { rowsPerChange: 8 } },
      {
        onMessage: async () => {
          const run = meanwhile
          meanwhile = null
          await run?.()
        }
      }
    )
    const booked: Awaited<ReturnType<typeof join>>[] = []
    for (const name of names) {
      booked.push(await join(name))
    }
    booked.sort((a, b) => (a.booking.id < b.booking.id ? 1 : -1))
    const [last, ...others] = booked
    await test.forget()
    let late = ""
    // Two people change their mind once the first part is saved.
    meanwhile = async () => {
      vi.setSystemTime(at("2027-01-04T08:01"))
      late = (await joinDate(0, "Late")).booking.id
      await test.api.cancelBooking({ bookingId: last!.booking.id, key: last!.key! }, guest)
      await test.api.cancelEvent({ eventId: ids[7]! }, maya)
    }
    await update({ startTime: at("2027-01-05T17:00") })
    const people = (await told("series.rescheduled")).flatMap((part) => part.people)
    expect(late).not.toBe("")
    expect(people.map(({ bookingId }) => bookingId).sort()).toEqual(others.map(({ booking }) => booking.id).sort())
    expect(people.map(({ eventIds }) => eventIds.length).sort()).toEqual([7, 7, 7, 7, 7, 8])
    await checkEverything(test)
  })

  it("keeps the places of someone who signs up again before they're reached", async () => {
    let meanwhile: (() => Promise<unknown>) | null = null
    const { test, seriesId, ids, update } = await open(
      {},
      { limits: { rowsPerChange: 8 } },
      {
        onMessage: async () => {
          const run = meanwhile
          meanwhile = null
          await run?.()
        }
      }
    )
    const people = ["theo", "priya", "sam", "eve", "nina"]
    const join = async () =>
      Promise.all(
        people.map(async (name) => {
          const { booking, events } = await test.api.book({ seriesId }, test.as(name))
          return [name, booking.id, events.length]
        })
      )
    const before = await join()
    await test.forget()
    let again: unknown = null
    meanwhile = async () => {
      again = await join()
    }
    await update({ startTime: at("2027-03-02T18:00") })
    expect(again).toEqual(before)
    const { counts } = await test.api.listAttendees({ eventId: ids[0]! }, test.as("maya"))
    expect(counts?.status.confirmed).toBe(people.length)
    await checkEverything(test)
  })

  it("keeps an answer to the new time that someone gives before they're reached", async () => {
    let meanwhile: (() => Promise<unknown>) | null = null
    const { test, ids, update } = await open(
      { disableCancelling: true },
      { limits: { rowsPerChange: 8 } },
      {
        onMessage: async () => {
          const run = meanwhile
          meanwhile = null
          await run?.()
        }
      }
    )
    const people = ["theo", "priya", "sam", "eve", "nina"]
    const booked = await Promise.all(
      people.map(async (name) => ({ name, ...(await test.api.book({ eventId: ids[7]! }, test.as(name))) }))
    )
    await Promise.all(
      Array.from({ length: 7 }, async (_, index) => test.api.book({ eventId: ids[index]! }, test.as("theo")))
    )
    await test.forget()
    meanwhile = async () => {
      vi.setSystemTime(at("2027-01-04T08:01"))
      for (const { name, booking } of booked) {
        const input = { bookingId: booking.id, eventId: ids[7]!, answer: "yes" as const }
        await test.api.answerBookingEvent(input, test.as(name))
      }
    }
    await update({ startTime: at("2027-01-05T17:00") })
    await test.sent()
    for (const { name, booking } of booked) {
      const { events } = await test.api.getBooking({ bookingId: booking.id }, test.as(name))
      expect([events[0]!.startTime, events[0]!.canCancel]).toEqual([at("2027-01-28T17:00"), false])
    }
    await checkEverything(test)
  })

  it("takes along people who join while the change is being worked out", async () => {
    let meanwhile: (() => Promise<unknown>) | null = null
    const { test, dates, join, update } = await open(
      {},
      {
        limits: { rowsPerChange: 8 },
        hooks: {
          before: {
            updateSeries: async ({ input }) => {
              await meanwhile?.()
              return input
            }
          }
        }
      }
    )
    meanwhile = async () => {
      vi.setSystemTime(at("2027-01-04T08:01"))
      await Promise.all(names.map(async (name) => join(name)))
    }
    await update({ startTime: at("2027-01-05T17:00") })
    await test.sent()
    expect((await dates()).every(({ coming }) => coming === names.length)).toBe(true)
    await checkEverything(test)
  })

  it("confirms every request, also when it would have run out before it's reached", async () => {
    let meanwhile: (() => void) | null = null
    const { test, maya, ids, join, update } = await open(
      { requiresConfirmation: true, confirmWithin: 60 },
      { limits: { rowsPerChange: 8 } },
      {
        onMessage: async () => {
          const run = meanwhile
          meanwhile = null
          run?.()
        }
      }
    )
    const booked = []
    for (const name of names) {
      booked.push((await join(name)).booking.id)
    }
    await test.forget()
    meanwhile = () => vi.setSystemTime(at("2027-01-04T10:00"))
    await update({ startTime: at("2027-01-05T17:00") })
    const confirmed = (await test.sent("booking.confirmed")).map(
      ({ data }) => (data as { booking: { id: string } }).booking.id
    )
    expect(confirmed.sort()).toEqual(booked.sort())
    expect(await test.sent("booking.declined")).toEqual([])
    const { counts } = await test.api.listAttendees({ eventId: ids[7]! }, maya)
    expect(counts?.status).toMatchObject({ confirmed: names.length, pending: 0, declined: 0 })
    await checkEverything(test)
  })

  it("moves within what Cloudflare D1 allows per request", async () => {
    const { test, seriesId, join } = await open({
      recurrence: "FREQ=WEEKLY;COUNT=52",
      reminders: [{ minutesBeforeEvent: 60, recipient: "attendees" }]
    })
    for (const name of names) {
      await join(name)
    }
    await test.forget()
    const counted = limitQueries(test.database, 50)
    let delivery: Promise<unknown> = Promise.resolve()
    const waitUntil = (promise: Promise<unknown>) => void (delivery = promise)
    const input = { seriesId, startTime: at("2027-01-06T17:00"), location: "Hall 2", hosts: hostedBy("maya", "theo") }
    const { result, queries } = await counted(async () =>
      test.api.updateSeries(input, { ...test.as("ada"), waitUntil })
    )
    await delivery
    expect(queries).toBeLessThanOrEqual(50)
    expect(result.series.lastStartTime).toEqual(at("2027-12-29T17:00"))
    await checkEverything(test)
  })
})
