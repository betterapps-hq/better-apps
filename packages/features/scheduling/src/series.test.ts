// Something that repeats: its dates, the ones that are added later, and who sees it.
import { describe, expect, it } from "vite-plus/test"
import { at, guest, limitQueries, refusal, setup, setupTeam, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

// The first Tuesday after the clock stops, at 18:00 in New York.
const firstTuesday = at("2027-01-05T23:00")

type NewEvent = Parameters<TestApp["api"]["createEvent"]>[0]

const evenings: NewEvent = {
  title: "Epee for beginners",
  startTime: firstTuesday,
  durationMinutes: 90,
  timeZone: "America/New_York",
  recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=16",
  isPublic: true,
  capacity: 12
}

async function open(input: Partial<NewEvent> = {}, options: Parameters<typeof setup>[0] = {}) {
  const test = setup(options) as TestApp
  const maya = test.as("maya")
  const made = await test.api.createEvent({ ...evenings, ...input }, maya)
  const seriesId = made.seriesId!
  const dates = async (extra: object = {}) =>
    (await test.api.listEvents({ seriesId, limit: 100, ...extra }, maya)).events
  const see = async (as: object = maya) => test.api.getSeries({ seriesId }, as)
  return { test, maya, made, seriesId, dates, see }
}

describe("a class that repeats", () => {
  it("has an event for each date, at the same local time", async () => {
    const { test, made, seriesId, dates } = await open({ startTime: at("2027-03-04T23:00") })
    expect(made).toMatchObject({
      event: { seriesId, startTime: at("2027-03-04T23:00"), originalStartTime: at("2027-03-04T23:00"), seatsLeft: 12 },
      viewer: { role: "host", canManage: true },
      overlaps: []
    })
    const events = await dates()
    expect(events).toHaveLength(16)
    // The clocks go forward on March 14.
    expect(events.slice(0, 5).map(({ startTime }) => startTime)).toEqual([
      at("2027-03-04T23:00"),
      at("2027-03-09T23:00"),
      at("2027-03-11T23:00"),
      at("2027-03-16T22:00"),
      at("2027-03-18T22:00")
    ])
    expect(new Set(events.map(({ startTime, endTime }) => endTime.getTime() - startTime.getTime()))).toEqual(
      new Set([90 * 60_000])
    )
    expect(events.every(({ hosts }) => hosts.length === 1 && hosts[0]?.userId === "maya")).toBe(true)
    await checkEverything(test)
  })

  it("leaves out holidays, on the calendar and when later dates are added", async () => {
    // Every Tuesday, with a list of all the days the club is closed: two are its own, and one is a Wednesday.
    const excludedDates = ["2027-12-28", "2027-01-19", "2027-01-20", "2027-01-19"]
    const { test, maya, seriesId, dates, see } = await open(
      { recurrence: "FREQ=WEEKLY", excludedDates },
      { limits: { daysPlannedAhead: 21 } }
    )
    const days = async () => (await dates()).map(({ startTime }) => startTime.toISOString().slice(5, 10))
    expect((await see()).series.excludedDates).toEqual(["2027-01-19", "2027-01-20", "2027-12-28"])
    expect(await days()).toEqual(["01-05", "01-12"])
    await test.goTo(at("2027-01-06T05:00"))
    expect(await days()).toEqual(["01-12", "01-26"])
    // From Wednesday 13 January on. The gap moves with the dates around it, so the 27th is next.
    const next = (await dates())[0]!
    const moved = { seriesId, startTime: new Date(next.startTime.getTime() + 24 * 60 * 60_000) }
    expect((await test.api.updateSeries(moved, maya)).series.excludedDates).toEqual([
      "2027-01-20",
      "2027-01-21",
      "2027-12-28"
    ])
    expect(await days()).toEqual(["01-13", "01-27"])
    // By Christmas, only a Tuesday was left out, and it's on Wednesdays now.
    for (let month = 2; month <= 12; month += 1) {
      await test.goTo(at(`2027-${String(month).padStart(2, "0")}-20T12:00`))
    }
    expect(await days()).toEqual(["12-22", "12-29", "01-05"])
    await checkEverything(test)
  })

  it("counts the days it leaves out, and takes only days that it can leave out", async () => {
    const { test, maya, dates } = await open({ excludedDates: ["2027-01-07", "2027-02-25"] })
    expect(await dates()).toHaveLength(14)
    const make = async (input: object) => refusal(test.api.createEvent({ ...evenings, ...input }, maya))
    for (const excludedDates of [["2027-01-05"], ["2027-02-30"], ["2027-01-07T18:00"], [""]]) {
      expect(await make({ excludedDates })).toBe("INVALID_INPUT")
    }
    expect(await make({ recurrence: undefined, excludedDates: ["2027-01-07"] })).toBe("INVALID_INPUT")
    const many = Array.from({ length: 366 }, (_, day) =>
      new Date(Date.UTC(2028, 0, 1 + day)).toISOString().slice(0, 10)
    )
    expect(await make({ excludedDates: many })).toBe("INVALID_INPUT")
    // A form with nothing to leave out can send an empty list, also for one date.
    const { seriesId } = await test.api.createEvent({ ...evenings, recurrence: undefined, excludedDates: [] }, maya)
    expect(seriesId).toBeNull()
  })

  it("gives people who book it all no place on a day that's left out", async () => {
    for (const bookedAsWhole of [true, false]) {
      const excludedDates = ["2027-01-12", "2027-01-14"]
      const { test, seriesId } = await open({
        recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=5",
        bookedAsWhole,
        excludedDates
      })
      const { events } = await test.api.book({ seriesId, name: "Bo", email: "bo@client.test" }, guest)
      expect(events.map(({ startTime }) => startTime.toISOString().slice(5, 10))).toEqual(["01-05", "01-07", "01-19"])
      await checkEverything(test)
    }
  })

  it("sends one message with all of its dates", async () => {
    const { test, seriesId, dates } = await open()
    const events = await dates()
    expect(await test.sent()).toMatchObject([
      {
        type: "series.created",
        data: {
          series: { id: seriesId, title: "Epee for beginners" },
          eventIds: events.map(({ id }) => id),
          people: []
        }
      }
    ])
  })

  it("is one thing in the list of series", async () => {
    const { test, seriesId, dates, see } = await open({ description: "Bring a glove." })
    const events = await dates()
    const { series, viewer } = await see()
    expect(series).toMatchObject({
      id: seriesId,
      orgId: "acme",
      eventTypeId: null,
      status: "scheduled",
      title: "Epee for beginners",
      description: "Bring a glove.",
      recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=16",
      startTime: firstTuesday,
      timeZone: "America/New_York",
      durationMinutes: 90,
      capacity: 12,
      seatsLeft: null,
      bookedAsWhole: false,
      hosts: [{ userId: "maya", name: "Maya Chen" }],
      firstStartTime: events[0]!.startTime,
      lastStartTime: events[15]!.startTime
    })
    expect(viewer).toMatchObject({ role: "host", canManage: true, canBook: true, bookingId: null })
    expect(await test.api.listSeries({}, test.as("maya"))).toEqual({ series: [{ ...series, viewer }], cursor: null })
  })

  it("answers `null` for something that doesn't repeat", async () => {
    const { made } = await open({ recurrence: undefined })
    expect(made).toMatchObject({ seriesId: null, event: { seriesId: null, originalStartTime: null } })
  })

  it("refuses a rule that doesn't fit", async () => {
    const test = setup() as TestApp
    const make = async (input: Partial<NewEvent>) =>
      test.api.createEvent({ ...evenings, ...input }, test.as("maya")).then(
        () => null,
        (error: { issues?: { path?: unknown[] }[] }) => error.issues?.[0]?.path
      )
    expect(await make({ recurrence: "FREQ=WEEKLY;COUNT=3;UNTIL=20270301" })).toEqual(["recurrence"])
    expect(await make({ recurrence: "FREQ=WEEKLY;BYHOUR=9" })).toEqual(["recurrence"])
    expect(await make({ recurrence: "every Tuesday" })).toEqual(["recurrence"])
    // It starts on a Tuesday.
    expect(await make({ recurrence: "FREQ=WEEKLY;BYDAY=WE" })).toEqual(["recurrence"])
    expect(await make({ recurrence: "FREQ=DAILY;COUNT=366" })).toEqual(["recurrence"])
    expect(await make({ recurrence: "FREQ=DAILY;UNTIL=20290101" })).toEqual(["recurrence"])
    expect(await make({ recurrence: undefined, bookedAsWhole: true })).toEqual(["bookedAsWhole"])
    expect(await make({ recurrence: "FREQ=DAILY;COUNT=365" })).toBeNull()
    await checkEverything(test)
  })

  it("asks the app's rule about the series, before it has an id", async () => {
    const asked: unknown[] = []
    const { test } = await open(
      {},
      {
        canManage: ({ actor, series, event, eventType }) => {
          asked.push(series ? { title: series.title, id: series.id, others: [event, eventType] } : event?.seriesId)
          return actor.userId === "maya"
        }
      }
    )
    expect(asked[0]).toEqual({ title: "Epee for beginners", id: null, others: [undefined, undefined] })
    expect(await refusal(test.api.createEvent(evenings, test.as("theo")))).toBe("FORBIDDEN")
  })

  it("says what's in the way on any of its dates, also of itself", async () => {
    const test = await setupTeam()
    const maya = test.as("maya")
    const { event: other } = await test.api.createEvent(
      { title: "Staff meeting", startTime: at("2027-01-13T00:00"), durationMinutes: 60 },
      maya
    )
    const made = await test.api.createEvent({ ...evenings, recurrence: "FREQ=WEEKLY;COUNT=3" }, maya)
    const { events } = await test.api.listEvents({ seriesId: made.seriesId! }, maya)
    expect(made.overlaps).toEqual([
      {
        userId: "maya",
        resourceId: null,
        startTime: other.startTime,
        endTime: other.endTime,
        eventId: other.id,
        title: "Staff meeting",
        forEventId: events[1]!.id
      }
    ])
    const long = await test.api.createEvent(
      {
        title: "Night watch",
        startTime: at("2027-02-01T20:00"),
        durationMinutes: 1500,
        recurrence: "FREQ=DAILY;COUNT=3"
      },
      maya
    )
    const nights = (await test.api.listEvents({ seriesId: long.seriesId! }, maya)).events
    expect(long.overlaps.map(({ eventId, forEventId }) => [eventId, forEventId])).toEqual([
      [nights[0]!.id, nights[1]!.id],
      [nights[1]!.id, nights[2]!.id]
    ])
  })
})

describe("one date of a class", () => {
  it("can move alone, and keeps the start that the rule gave it", async () => {
    const { test, maya, dates, see } = await open({ recurrence: "FREQ=WEEKLY;COUNT=3" })
    const [first, , last] = await dates()
    const later = at("2027-02-01T23:00")
    await test.api.updateEvent({ eventId: last!.id, startTime: later }, maya)
    expect(await dates()).toMatchObject([{}, {}, { startTime: later, originalStartTime: last!.startTime }])
    expect((await see()).series).toMatchObject({ firstStartTime: firstTuesday, lastStartTime: later })
    const earlier = at("2027-01-05T15:00")
    await test.api.updateEvent({ eventId: first!.id, startTime: earlier }, maya)
    expect((await see()).series).toMatchObject({
      firstStartTime: earlier,
      lastStartTime: later,
      startTime: firstTuesday
    })
    await checkEverything(test)
  })

  it("can be cancelled alone, and the class ends with its last one", async () => {
    const { test, maya, dates, see, seriesId } = await open({ recurrence: "FREQ=WEEKLY;COUNT=3" })
    const events = await dates()
    await test.api.cancelEvent({ eventId: events[0]!.id }, maya)
    expect((await see()).series).toMatchObject({ status: "scheduled", firstStartTime: events[1]!.startTime })
    // Both at once: one of the two finds that nothing is left.
    await Promise.all([1, 2].map(async (index) => test.api.cancelEvent({ eventId: events[index]!.id }, maya)))
    const { series, viewer } = await see()
    expect(series.status).toBe("cancelled")
    expect(viewer.canBook).toBe(false)
    expect((await test.api.listSeries({}, maya)).series).toEqual([])
    expect((await test.api.listSeries({ status: "cancelled" }, maya)).series.map(({ id }) => id)).toEqual([seriesId])
    await checkEverything(test)
    await test.api.updateEvent({ eventId: events[1]!.id, status: "scheduled" }, maya)
    expect((await see()).series).toMatchObject({
      status: "scheduled",
      firstStartTime: events[1]!.startTime,
      lastStartTime: events[1]!.startTime
    })
    await checkEverything(test)
  })

  it("can be booked on its own", async () => {
    const { test, dates, see } = await open({ recurrence: "FREQ=WEEKLY;COUNT=3" })
    const events = await dates()
    await test.api.book({ eventId: events[1]!.id }, test.as("theo"))
    expect((await dates()).map(({ coming }) => coming)).toEqual([0, 1, 0])
    expect((await see(test.as("theo"))).viewer).toMatchObject({ role: "attendee", canBook: true, canCancel: true })
  })
})

describe("a class with no end", () => {
  const weekly = { recurrence: "FREQ=WEEKLY" }

  it("has its dates a year ahead, and gets the next one each week", async () => {
    const { test, dates, see } = await open(weekly)
    const before = await dates()
    // 365 days after January 4, 2027.
    expect(before).toHaveLength(53)
    expect(before.at(-1)!.startTime).toEqual(at("2028-01-04T23:00"))
    await test.forget()
    const from = firstTuesday
    await test.goTo(at("2027-01-11T04:59"))
    expect(await dates({ from })).toHaveLength(53)
    // It's January 11 in New York.
    await test.goTo(at("2027-01-11T05:01"))
    const after = await dates({ from })
    expect(after).toHaveLength(54)
    expect(after.at(-1)).toMatchObject({
      startTime: at("2028-01-11T23:00"),
      hosts: [{ userId: "maya" }],
      capacity: 12,
      title: "Epee for beginners"
    })
    expect(await test.sent("series.extended")).toMatchObject([{ data: { eventIds: [after.at(-1)!.id] } }])
    expect((await see()).series.lastStartTime).toEqual(at("2028-01-11T23:00"))
    await checkEverything(test)
  })

  it("catches up after its timer didn't run for a while, and leaves out what has passed", async () => {
    const { test, maya, seriesId } = await open(weekly)
    await test.goTo(at("2028-02-01T12:00"))
    const { events } = await test.api.listEvents({ seriesId, limit: 100, from: at("2027-12-20T00:00") }, maya)
    expect(events.slice(0, 4).map(({ startTime }) => startTime)).toEqual([
      at("2027-12-21T23:00"),
      at("2027-12-28T23:00"),
      at("2028-01-04T23:00"),
      at("2028-02-01T23:00")
    ])
    expect(events.at(-1)!.startTime).toEqual(at("2029-01-30T23:00"))
    await checkEverything(test)
  })

  it("starts with one date when it begins later than that", async () => {
    const { test, dates } = await open({ ...weekly, startTime: at("2028-06-06T22:00") })
    expect(await dates({ from: at("2027-01-01T00:00") })).toHaveLength(1)
    await test.goTo(at("2027-06-20T12:00"))
    expect(await dates()).toHaveLength(2)
    await checkEverything(test)
  })

  it("goes on after its dates were cancelled", async () => {
    const { test, maya, dates, see } = await open({ recurrence: "FREQ=YEARLY" })
    const [only] = await dates()
    await test.api.cancelEvent({ eventId: only!.id }, maya)
    expect((await see()).series.status).toBe("cancelled")
    await test.app.deliverEvents()
    expect((await see()).series).toMatchObject({ status: "scheduled", firstStartTime: at("2028-01-05T23:00") })
    await checkEverything(test)
  })

  it("always has its next date, however far ahead that is", async () => {
    const limits = { daysPlannedAhead: 7 }
    const { test, maya, seriesId, dates, see } = await open({ recurrence: "FREQ=WEEKLY;INTERVAL=3" }, { limits })
    const starts = ["2027-01-05T23:00", "2027-01-26T23:00", "2027-02-16T23:00", "2027-03-09T23:00", "2027-03-30T22:00"]
    for (let day = 0; day < 80; day += 1) {
      await test.goTo(new Date(at("2027-01-04T12:00").getTime() + day * 24 * 60 * 60_000))
      const next = starts.map(at).find((start) => start > new Date())
      expect((await dates())[0]?.startTime).toEqual(next)
      expect((await test.api.listSeries({ orgId: "acme" }, maya)).series.map(({ id }) => id)).toEqual([seriesId])
    }
    expect((await see()).series.lastStartTime).toEqual(at("2027-03-30T22:00"))
    await checkEverything(test)
  })

  it("gets another date when a host cancels the last one it has", async () => {
    const { test, maya, dates } = await open({ recurrence: "FREQ=YEARLY;INTERVAL=2" })
    await test.goTo(at("2027-01-05T06:00"))
    const [first, second] = await dates()
    expect([first, second].map((date) => date?.startTime)).toEqual([firstTuesday, at("2029-01-05T23:00")])
    await test.goTo(at("2027-06-01T12:00"))
    await test.api.cancelEvent({ eventId: second!.id }, maya)
    await test.app.deliverEvents()
    expect((await dates()).map(({ startTime }) => startTime)).toEqual([at("2031-01-05T23:00")])
    await checkEverything(test)
  })

  it("adds dates without a host who left the organization", async () => {
    const hosts = [{ userId: "maya" }, { userId: "theo" }]
    const { test, dates } = await open({ ...weekly, hosts }, { canManage: ({ actor }) => actor.userId === "maya" })
    test.identity.getActorsFor = async (userIds) =>
      userIds.filter((userId) => userId !== "theo").map((userId) => test.identity.actor(userId))
    await test.goTo(at("2027-01-11T06:00"))
    const events = await dates()
    expect(events.at(-2)!.hosts).toHaveLength(2)
    expect(events.at(-1)!.hosts).toMatchObject([{ userId: "maya" }])
  })
})

describe("who sees a class", () => {
  it("is whoever can see it by the app's rules, or has a date of it", async () => {
    const { test, dates, see } = await open({ isPublic: false }, { canView: () => false })
    const events = await dates()
    expect(await refusal(see(test.as("theo")))).toBe("NOT_FOUND")
    expect((await test.api.listSeries({}, test.as("theo"))).series).toEqual([])
    await test.api.invite({ eventId: events[3]!.id, people: [{ userId: "theo" }] }, test.as("maya"))
    expect((await see(test.as("theo"))).viewer).toMatchObject({ role: "attendee", mustAnswer: true, canBook: true })
    expect((await test.api.listSeries({}, test.as("theo"))).series).toHaveLength(1)
    expect((await test.api.listSeries({ mine: true }, test.as("theo"))).series).toHaveLength(1)
    expect(await refusal(see(test.as("gus")))).toBe("NOT_FOUND")
    expect(await refusal(see(guest))).toBe("NOT_FOUND")
  })

  it("is anyone when it's public, without where it is and how to reach its hosts", async () => {
    const { test, see, seriesId } = await open({ location: "Studio 2" })
    const { series, viewer } = await see(guest)
    expect(series).toMatchObject({
      location: null,
      hosts: [{ userId: "maya", name: "Maya Chen", email: null, timeZone: null }]
    })
    expect(viewer).toEqual({
      canJoinWaitlist: false,
      bookingId: null,
      role: null,
      canBook: true,
      cannotBookReason: null,
      canManage: false,
      canReschedule: false,
      canCancel: false,
      canDecide: false,
      mustAnswer: false
    })
    expect((await test.api.listSeries({ orgId: "acme" }, guest)).series.map(({ id }) => id)).toEqual([seriesId])
    expect(await refusal(test.api.listSeries({}, guest))).toBe("UNAUTHENTICATED")
  })

  it("sees where it is before they book, when that's public", async () => {
    const { test, maya, see, seriesId, dates } = await open({ location: "Studio 2", isLocationPublic: true })
    const [first, second] = await dates()
    expect((await see(guest)).series).toMatchObject({ location: "Studio 2", isLocationPublic: true })
    const { event } = await test.api.getEvent({ eventId: first!.id }, guest)
    expect(event).toMatchObject({ location: "Studio 2", hosts: [{ email: null }] })
    // One date can keep it to those who come.
    await test.api.updateEvent({ eventId: second!.id, isLocationPublic: false }, maya)
    const list = async () => (await test.api.listEvents({ seriesId, limit: 2 }, guest)).events
    expect((await list()).map(({ location }) => location)).toEqual(["Studio 2", null])
    await test.api.updateSeries({ seriesId, isLocationPublic: false }, maya)
    expect((await list()).map(({ location }) => location)).toEqual([null, null])
    expect((await see(guest)).series.location).toBeNull()
  })

  it("is also a stand-in, who isn't a host of the whole class", async () => {
    const { test, maya, dates, see } = await open({ isPublic: false }, { canView: () => false })
    const events = await dates()
    // Someone at the desk, who the app lets do this.
    await test.api.updateEvent({ eventId: events[2]!.id, hosts: [{ userId: "theo" }] })
    expect((await see(test.as("theo"))).viewer).toMatchObject({ role: null, canManage: false })
    const own = await test.api.listEvents({ mine: true }, test.as("theo"))
    expect(own.events.map(({ id }) => id)).toEqual([events[2]!.id])
    // The class is still Maya's, and that date too, although she doesn't teach it.
    const asMaya = await test.api.getEvent({ eventId: events[2]!.id }, maya)
    expect(asMaya.viewer).toMatchObject({ role: "host", canManage: true })
    const mine = await test.api.listEvents({ mine: true, limit: 100 }, maya)
    expect(mine.events).toHaveLength(15)
  })

  it("closes its sign-up with the settings that its dates have", async () => {
    const { test, dates, see } = await open({ recurrence: "FREQ=WEEKLY;COUNT=2", closesAt: at("2027-01-06T00:00") })
    expect((await see(guest)).viewer.canBook).toBe(true)
    // Whoever was invited to a date can still say yes, also by booking it.
    const next = (await dates())[1]!
    await test.api.invite({ eventId: next.id, people: [{ userId: "theo" }] }, test.as("maya"))
    await test.goTo(at("2027-01-06T01:00"))
    expect((await see(guest)).viewer.canBook).toBe(false)
    expect((await see(test.as("theo"))).viewer.canBook).toBe(true)
    expect((await test.api.getEvent({ eventId: next.id }, test.as("theo"))).viewer.canBook).toBe(true)
    await test.api.book({ eventId: next.id }, test.as("theo"))
    expect((await see(test.as("theo"))).viewer.canBook).toBe(false)
  })

  it("can't be booked again by someone who has every date", async () => {
    const { test, dates, see } = await open({ recurrence: "FREQ=WEEKLY;COUNT=2" })
    const theo = test.as("theo")
    const events = await dates()
    await test.api.book({ eventId: events[0]!.id }, theo)
    expect((await see(theo)).viewer.canBook).toBe(true)
    await test.api.book({ eventId: events[1]!.id }, theo)
    expect((await see(theo)).viewer.canBook).toBe(false)
    expect((await see(guest)).viewer.canBook).toBe(true)
  })
})

describe("finding classes", () => {
  it("takes the same filters as events, and pages through them by the first date", async () => {
    const test = setup({ canManage: ({ actor }) => actor.userId === "maya" }) as TestApp
    const maya = test.as("maya")
    const make = async (title: string, startTime: Date, extra: Partial<NewEvent> = {}) =>
      (await test.api.createEvent({ ...evenings, title, startTime, recurrence: "FREQ=WEEKLY;COUNT=4", ...extra }, maya))
        .seriesId!
    const third = await make("Foil", at("2027-03-01T10:00"))
    const first = await make("Epee", at("2027-01-06T10:00"))
    const second = await make("Sabre", at("2027-02-03T10:00"), { hosts: [{ userId: "theo" }] })
    const find = async (input: Parameters<TestApp["api"]["listSeries"]>[0]) =>
      (await test.api.listSeries(input, maya)).series.map(({ id }) => id)
    expect(await find({})).toEqual([first, second, third])
    expect(await find({ direction: "desc" })).toEqual([third, second, first])
    expect(await find({ search: "SAB" })).toEqual([second])
    expect(await find({ hostId: "theo" })).toEqual([second])
    expect(await find({ seriesId: [first, third] })).toEqual([first, third])
    expect(await find({ from: at("2027-02-01T00:00"), to: at("2027-02-10T00:00") })).toEqual([second])
    expect(await find({ mine: true })).toEqual([first, third])
    expect(await find({ updatedAfter: at("2027-06-01T00:00") })).toEqual([])
    const page = await test.api.listSeries({ limit: 2 }, maya)
    expect(page.series.map(({ id }) => id)).toEqual([first, second])
    expect(await find({ limit: 2, cursor: page.cursor! })).toEqual([third])
    const { events } = await test.api.listEvents({ seriesId: [first, second], limit: 100 }, maya)
    expect(events).toHaveLength(8)
    expect((await test.api.listBookings({ seriesId: first }, maya)).bookings).toEqual([])
  })

  it("takes a few queries, also for many and with a year of dates", async () => {
    const test = setup() as TestApp
    const maya = test.as("maya")
    const counted = limitQueries(test.database, 50)
    const { result: made } = await counted(async () =>
      test.api.createEvent({ ...evenings, recurrence: "FREQ=DAILY" }, maya)
    )
    for (let index = 0; index < 12; index += 1) {
      await test.api.createEvent({ ...evenings, title: `Class ${index}`, recurrence: "FREQ=WEEKLY;COUNT=2" }, maya)
    }
    const visits = await test.api.listEvents({ seriesId: made.seriesId! }, test.as("theo"))
    await test.api.book({ eventId: visits.events[0]!.id }, test.as("theo"))
    const classes = await counted(async () => test.api.listSeries({}, test.as("theo")))
    expect(classes.result.series).toHaveLength(13)
    const events = await counted(async () => test.api.listEvents({ limit: 100 }, test.as("theo")))
    expect(events.result.events).toHaveLength(100)
    expect(classes.queries).toBeLessThanOrEqual(12)
    expect(events.queries).toBeLessThanOrEqual(15)
  })
})
