import type { ApiCallOptions } from "better-apps"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  adminSeesAll,
  at,
  colleagues,
  giveHours,
  guest,
  hostedBy,
  limitQueries,
  openTeam,
  refusal,
  setup,
  setupTeam,
  stopTheClock,
  visitor,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { eventTypeHostModel } from "./schema.js"

stopTheClock()

const tuesday = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }
const nineToTwelve = { TU: [["09:00", "12:00"]] } as const
const tenToTwo = { TU: [["10:15", "14:00"]] } as const

type EventTypeInput = Parameters<TestApp["api"]["createEventType"]>[0]

/** The times that are open on Tuesday, such as `10:30`, in UTC. */
async function times({ api }: Pick<TestApp, "api">, eventTypeId: string, extra: object = {}, as: object = guest) {
  const { slots } = await api.getAvailability({ eventTypeId, ...tuesday, ...extra }, as)
  return slots.map(({ startTime }) => startTime.toISOString().slice(11, 16))
}

/** Books a time on Tuesday as a visitor, and says who hosts it. */
async function bookAt(
  { api }: Pick<TestApp, "api">,
  eventTypeId: string,
  time: string,
  extra: object = {},
  as: ApiCallOptions = guest
) {
  const startTime = at(`2027-01-05T${time}`)
  const { events, booking, key, overlaps } = await api.book(
    { eventTypeId, startTime, ...("person" in extra ? {} : visitor), ...extra },
    as
  )
  const [event] = events
  return {
    hosts: event!.hosts.map(({ userId }) => userId),
    eventId: event!.id,
    bookingId: booking.id,
    key: key ?? "",
    overlaps
  }
}

describe("a collective event type", () => {
  it("is open when everyone is free, from the start of the time they share", async () => {
    const test = await setupTeam(nineToTwelve)
    await test.api.updateSchedule({
      scheduleId: (await test.api.listSchedules({ userId: "ben" })).schedules[0]!.id,
      hours: tenToTwo
    })
    const id = await openTeam(test, hostedBy("ann", "ben"), { availabilityMethod: "collective", durationMinutes: 30 })
    expect(await times(test, id)).toEqual(["10:15", "10:45", "11:15"])
    const { hosts } = await bookAt(test, id, "10:45")
    expect(hosts).toEqual(["ann", "ben"])
    expect(await times(test, id)).toEqual(["10:15", "11:15"])
  })

  it("moves with all of them, and says no when one of them can't", async () => {
    const test = await setupTeam(nineToTwelve)
    const together = await openTeam(test, hostedBy("ann", "ben"), { availabilityMethod: "collective" })
    const alone = await openTeam(test, hostedBy("ben"))
    const { bookingId, eventId, key } = await bookAt(test, together, "09:00")
    await bookAt(test, alone, "10:00")
    expect(await times(test, together, { bookingId, key })).toEqual(["09:00", "11:00"])
    const move = async (time: string) =>
      test.api.rescheduleBooking({ bookingId, key, eventId, startTime: at(`2027-01-05T${time}`) }, guest)
    expect(await refusal(move("10:00"))).toBe("TAKEN")
    expect((await move("11:00")).events[0]?.hosts).toHaveLength(2)
    expect(await times(test, alone)).toEqual(["09:00"])
  })

  it("is closed while one of them has no hours, or has left", async () => {
    const test = await setupTeam(nineToTwelve)
    const withTheo = await openTeam(test, hostedBy("ann", "theo"), { availabilityMethod: "collective" })
    expect(await times(test, withTheo)).toEqual([])
    const id = await openTeam(test, hostedBy("ann", "ben"), { availabilityMethod: "collective" })
    expect(await times(test, id)).toHaveLength(3)
    test.identity.getActorsFor = async (userIds) =>
      userIds.filter((userId) => userId !== "ben").map((userId) => test.identity.actor(userId))
    expect(await times(test, id)).toEqual([])
    expect(await refusal(bookAt(test, id, "10:00"))).toBe("TAKEN")
  })
})

describe("hosts who take turns", () => {
  it("shows a slot while any of them is free, and picks whoever was booked longest ago", async () => {
    const test = await setupTeam(nineToTwelve)
    const id = await openTeam(test, hostedBy("cat", "ann", "ben"))
    const hosts = []
    for (const time of ["09:00", "09:00", "10:00", "10:00", "11:00"]) {
      hosts.push(...(await bookAt(test, id, time)).hosts)
      await test.goTo(new Date(Date.now() + 60_000))
    }
    expect(hosts).toEqual(["ann", "ben", "cat", "ann", "ben"])
    expect(await times(test, id)).toEqual(["09:00", "10:00", "11:00"])
    await bookAt(test, id, "09:00")
    expect(await times(test, id)).toEqual(["10:00", "11:00"])
    expect(await refusal(bookAt(test, id, "09:00"))).toBe("TAKEN")
  })

  it("gives a slot to whoever's turn it is, also between two of their own", async () => {
    const test = await setupTeam(nineToTwelve)
    const { schedules } = await test.api.listSchedules({ userId: "ben" }, test.as("ben"))
    await test.api.updateSchedule({ scheduleId: schedules[0]!.id, hours: { TU: [["09:15", "12:00"]] } }, test.as("ben"))
    const id = await openTeam(test, hostedBy("ann", "ben"))
    expect(await times(test, id)).toEqual(["09:00", "09:15", "10:00", "10:15", "11:00"])
    expect((await bookAt(test, id, "09:15")).hosts).toEqual(["ann"])
    expect(await times(test, id)).toEqual(["09:15", "10:15", "11:00"])
  })

  it("lets a call that's cancelled, or goes to someone else, not count as a turn", async () => {
    const test = await setupTeam()
    const id = await openTeam(test, hostedBy("ann", "ben"))
    const ada = test.as("ada")
    const next = async (time: string) => {
      await test.goTo(new Date(Date.now() + 60_000))
      return bookAt(test, id, time)
    }
    const first = await next("09:00")
    expect(first.hosts).toEqual(["ann"])
    await test.api.cancelBooking({ bookingId: first.bookingId, key: first.key }, guest)
    const second = await next("10:00")
    expect(second.hosts).toEqual(["ann"])
    // Ben takes it over, so it's his turn that's gone.
    await test.goTo(new Date(Date.now() + 60_000))
    await test.api.updateEvent({ eventId: second.eventId, hosts: hostedBy("ben") }, ada)
    const third = await next("11:00")
    expect(third.hosts).toEqual(["ann"])
    await test.api.cancelEvent({ eventId: third.eventId }, ada)
    expect((await next("12:00")).hosts).toEqual(["ann"])
    expect((await next("13:00")).hosts).toEqual(["ben"])
    // One that comes back is a turn from then on.
    await test.goTo(new Date(Date.now() + 60_000))
    await test.api.updateEvent({ eventId: third.eventId, status: "scheduled" }, ada)
    expect((await next("14:00")).hosts).toEqual(["ben"])
  })

  it("counts each turn at one moment, also when an earlier call is saved later", async () => {
    const test = await setupTeam()
    const id = await openTeam(test, hostedBy("ann"))
    const ada = test.as("ada")
    // A call that started two seconds before the last one, or on a server whose clock is behind.
    const earlier = () => void vi.setSystemTime(Date.now() - 2000)
    const first = await bookAt(test, id, "09:00")
    earlier()
    const second = await bookAt(test, id, "10:00")
    await checkEverything(test)
    earlier()
    await test.api.cancelEvent({ eventId: second.eventId }, ada)
    await test.api.cancelEvent({ eventId: first.eventId }, ada)
    await checkEverything(test)
    earlier()
    await test.api.updateEvent({ eventId: first.eventId, status: "scheduled" }, ada)
    await checkEverything(test)
    earlier()
    const weekly = await openTeam(test, hostedBy("ann"), { recurrence: "FREQ=WEEKLY", maxOccurrences: 4 })
    await bookAt(test, weekly, "11:00", { recurrenceCount: 2 })
    earlier()
    await bookAt(test, weekly, "13:00", { recurrenceCount: 2 })
    await checkEverything(test)
    expect(test.errors).toEqual([])
  })

  it("adds a fixed host to every booking, with one from each group", async () => {
    const test = await setupTeam(nineToTwelve)
    const hosts = [
      { userId: "ann", isFixed: true },
      { userId: "ben", group: "sales" },
      { userId: "cat", group: "sales" },
      { userId: "dan", group: "engineers" },
      { userId: "eli", group: "engineers" }
    ]
    const id = await openTeam(test, hosts)
    const first = await bookAt(test, id, "09:00")
    expect(first.hosts).toEqual(["ann", "ben", "dan"])
    expect((await bookAt(test, id, "10:00")).hosts).toEqual(["ann", "cat", "eli"])
    // Nobody from sales is free, so there's nothing left at eleven.
    const sales = await openTeam(test, hostedBy("ben", "cat"), { availabilityMethod: "collective" })
    await bookAt(test, sales, "11:00")
    expect(await times(test, id)).toEqual([])
    await test.api.cancelBooking({ bookingId: first.bookingId, key: first.key }, guest)
    expect(await times(test, id)).toEqual(["09:00"])
  })

  it("counts a team's slots from when the last of them starts", async () => {
    const test = await setupTeam({ TU: [["09:00", "11:00"]] })
    const [early, late] = [
      await test.api.listSchedules({ userId: "ben" }),
      await test.api.listSchedules({ userId: "cat" })
    ]
    await test.api.updateSchedule({ scheduleId: early.schedules[0]!.id, hours: { TU: [["08:20", "10:20"]] } })
    await test.api.updateSchedule({ scheduleId: late.schedules[0]!.id, hours: { TU: [["09:10", "11:10"]] } })
    const id = await openTeam(test, [{ userId: "ann", isFixed: true }, ...hostedBy("ben", "cat")])
    // With Ben it's 9:00 to 10:20, and with Cat 9:10 to 11:00.
    expect(await times(test, id)).toEqual(["09:00", "09:10"])
  })

  it("shows the slots of the half that waited longest, unless they have none", async () => {
    const test = await setupTeam({})
    for (const [index, { id }] of colleagues.entries()) {
      const { schedules } = await test.api.listSchedules({ userId: id })
      const hour = String(9 + index).padStart(2, "0")
      await test.api.updateSchedule({
        scheduleId: schedules[0]!.id,
        hours: { TU: [[`${hour}:00`, `${hour}:30`]], WE: [["09:00", "17:00"]] }
      })
    }
    const hosts = hostedBy(...colleagues.map(({ id }) => id))
    const id = await openTeam(test, hosts, { availabilityMethod: "maxFairness", durationMinutes: 30 })
    expect(await times(test, id)).toEqual(["09:00", "10:00", "11:00"])
    // Ann had a turn, so she's one of the two who show nothing. Her slot can still be booked by someone who saw it.
    await test.api.book({ eventTypeId: id, startTime: at("2027-01-06T10:00"), ...visitor }, guest)
    expect(await times(test, id)).toEqual(["10:00", "11:00", "12:00"])
    expect((await bookAt(test, id, "09:00")).hosts).toEqual(["ann"])
    // When only the others have something in that time, everyone's slots are shown.
    const morning = { from: at("2027-01-05T13:00"), to: at("2027-01-05T14:00") }
    expect(await times(test, id, morning)).toEqual(["13:00"])
  })

  it("lets a front desk ask about one host, and book them", async () => {
    const test = await setupTeam(nineToTwelve)
    const ada = test.as("ada")
    const id = await openTeam(test, [...hostedBy("ann", "ben"), { userId: "cat", isFixed: true }])
    await bookAt(test, id, "09:00")
    expect(await times(test, id, { hostId: "ann" }, ada)).toEqual(["10:00", "11:00"])
    expect(await times(test, id, { hostId: "ben" }, ada)).toEqual(["10:00", "11:00"])
    const sam = { person: { name: "Sam" } }
    expect((await bookAt(test, id, "10:00", { hostId: "ann", ...sam }, ada)).hosts).toEqual(["ann", "cat"])
    expect(await refusal(bookAt(test, id, "10:00", { hostId: "ben", ...sam }, ada))).toBe("TAKEN")
    expect(await refusal(bookAt(test, id, "11:00", { hostId: "dan", ...sam }, ada))).toBe("INVALID_INPUT")
    expect(await refusal(bookAt(test, id, "11:00", { hostId: "ann" }))).toBe("FORBIDDEN")
  })
})

describe("booking over a conflict with several hosts", () => {
  it("lets a host go over their own calendar, and a manager over anyone's", async () => {
    const test = await setupTeam(nineToTwelve)
    const id = await openTeam(test, [{ userId: "cat", isFixed: true }, ...hostedBy("ann", "ben")])
    const alone = await openTeam(test, hostedBy("ann"))
    const catAlone = await openTeam(test, hostedBy("cat"))
    await bookAt(test, alone, "09:00")
    await bookAt(test, catAlone, "10:00")
    const over = { person: { name: "Sam" }, allowConflicts: true }
    // Ann goes over her own call, and Cat is free then.
    const own = await bookAt(test, id, "09:00", over, test.as("ann"))
    expect(own).toMatchObject({ hosts: ["ann", "cat"], overlaps: [{ userId: "ann" }] })
    expect(await refusal(bookAt(test, id, "10:00", over, test.as("ann")))).toBe("TAKEN")
    expect(await refusal(bookAt(test, id, "10:00", { ...over, hostId: "ben" }, test.as("ann")))).toBe("FORBIDDEN")
    const { hosts, overlaps } = await bookAt(test, id, "10:00", over, test.as("ada"))
    // Ben is free, and has waited longest.
    expect(hosts).toEqual(["ben", "cat"])
    expect(overlaps).toMatchObject([{ userId: "cat" }])
  })

  it("picks whoever's turn it is when nobody is free", async () => {
    const test = await setupTeam(nineToTwelve)
    const id = await openTeam(test, hostedBy("ann", "ben"))
    for (const time of ["09:00", "09:00"]) {
      await bookAt(test, id, time)
      await test.goTo(new Date(Date.now() + 60_000))
    }
    const over = { person: { name: "Sam" }, allowConflicts: true }
    expect(await bookAt(test, id, "09:00", over, test.as("ada"))).toMatchObject({
      hosts: ["ann"],
      overlaps: [{ userId: "ann" }]
    })
  })

  it("moves a call over a host's own calendar, and not over the other's", async () => {
    const test = await setupTeam(nineToTwelve)
    const id = await openTeam(test, hostedBy("ann", "ben"), { availabilityMethod: "collective" })
    await bookAt(test, await openTeam(test, hostedBy("ann")), "10:00")
    await bookAt(test, await openTeam(test, hostedBy("ben")), "11:00")
    const { bookingId, eventId } = await bookAt(test, id, "09:00")
    const move = async (time: string, userId: string) =>
      test.api.rescheduleBooking(
        { bookingId, eventId, startTime: at(`2027-01-05T${time}`), allowConflicts: true },
        test.as(userId)
      )
    expect(await refusal(move("11:00", "ann"))).toBe("TAKEN")
    expect((await move("10:00", "ann")).overlaps).toMatchObject([{ userId: "ann" }])
    expect((await move("11:00", "ada")).overlaps).toMatchObject([{ userId: "ben" }])
  })
})

describe("a time that a host proposed with another length", () => {
  it("has to be free for the other host all the way, also over a conflict", async () => {
    const test = await setupTeam()
    const settings = { durationMinutes: 30 }
    const together = await openTeam(test, hostedBy("ann", "ben"), { ...settings, availabilityMethod: "collective" })
    const bens = await openTeam(test, hostedBy("ben"), settings)
    const { booking, events } = await test.api.book(
      { eventTypeId: together, startTime: at("2027-01-05T10:00"), ...visitor },
      guest
    )
    const move = { bookingId: booking.id, eventId: events[0]!.id }
    const longer = { startTime: at("2027-01-05T11:00"), endTime: at("2027-01-05T12:30") }
    await test.api.requestReschedule({ ...move, answer: "maybe", proposedTime: longer }, test.as("ann"))
    // Ben has something on in its second half by then.
    await test.api.book({ eventTypeId: bens, startTime: at("2027-01-05T11:30"), ...visitor }, guest)
    const over = { ...move, startTime: longer.startTime, allowConflicts: true }
    expect(await refusal(test.api.rescheduleBooking(over, test.as("ann")))).toBe("TAKEN")
    const moved = await test.api.rescheduleBooking(over, test.as("ada"))
    expect(moved.events[0]).toMatchObject(longer)
    expect(moved.overlaps).toMatchObject([{ userId: "ben" }])
  })
})

describe("swapping a host", () => {
  async function booked() {
    const test = await setupTeam(nineToTwelve)
    const id = await openTeam(test, hostedBy("ann"))
    const made = await bookAt(test, id, "09:00")
    await test.forget()
    return { test, id, ...made, ada: test.as("ada") }
  }

  it("frees one and keeps the other busy, and tells the app who", async () => {
    const { test, id, eventId, bookingId, key, ada } = await booked()
    const ben = await openTeam(test, hostedBy("ben"))
    await bookAt(test, ben, "09:00")
    await test.forget()
    const { event, overlaps } = await test.api.updateEvent({ eventId, hosts: hostedBy("ben") }, ada)
    expect(event.hosts).toMatchObject([{ userId: "ben", name: "Ben Host" }])
    expect(overlaps).toMatchObject([{ userId: "ben", title: "Demo" }])
    expect(await times(test, id)).toEqual(["09:00", "10:00", "11:00"])
    expect(await test.sent()).toMatchObject([
      {
        type: "event.updated",
        data: {
          changed: ["hosts"],
          addedHosts: [{ userId: "ben", email: "ben@acme.test" }],
          removedHosts: [{ userId: "ann", email: "ann@acme.test" }],
          people: [{ email: visitor.email }]
        }
      }
    ])
    expect(await refusal(test.api.getEvent({ eventId }, test.as("ann")))).toBe("NOT_FOUND")
    expect((await test.api.getBooking({ bookingId, key }, guest)).events[0]?.hosts).toHaveLength(1)
    // Someone who's taken off and added again is in it once.
    await test.api.updateEvent({ eventId, hosts: hostedBy("ann", "ben") }, ada)
    const both = await test.api.updateEvent({ eventId, hosts: hostedBy("ben", "ann") }, ada)
    expect(both.event.hosts.map(({ userId }) => userId)).toEqual(["ann", "ben"])
    expect(await times(test, id)).toEqual(["10:00", "11:00"])
  })

  it("says what a new host's own calendar has at that time, and not what it has of the event itself", async () => {
    const busy = ["ann", "ben"].map((userId) => ({
      userId,
      startTime: at("2027-01-05T09:00"),
      endTime: at("2027-01-05T10:00")
    }))
    let hasCalendar = false
    const test = await setupTeam(nineToTwelve, { getBusyTimes: () => (hasCalendar ? busy : []) })
    const { eventId } = await bookAt(test, await openTeam(test, hostedBy("ann")), "09:00")
    // From now on the app gives scheduling Ann's calendar, which has this event, and Ben's, which has another.
    hasCalendar = true
    const update = { eventId, hosts: hostedBy("ann", "ben"), startTime: at("2027-01-05T09:30") }
    const { overlaps } = await test.api.updateEvent(update, test.as("ada"))
    expect(overlaps).toMatchObject([{ userId: "ben", eventId: null, startTime: busy[1]!.startTime }])
  })

  it("lets a host take someone off, and only a manager add someone", async () => {
    const { test, eventId, ada } = await booked()
    await test.api.updateEvent({ eventId, hosts: hostedBy("ann", "ben", "cat") }, ada)
    const as = (userId: string, hosts: string[]) =>
      test.api.updateEvent({ eventId, hosts: hostedBy(...hosts) }, test.as(userId))
    expect(await refusal(as("ann", ["ann", "ben", "dan"]))).toBe("FORBIDDEN")
    expect(await refusal(as("dan", ["dan"]))).toBe("NOT_FOUND")
    expect((await as("ann", ["ann", "ben"])).event.hosts).toHaveLength(2)
    const left = await as("ann", ["ben"])
    expect(left).toMatchObject({ event: { hosts: [{ userId: "ben" }] }, viewer: { role: null, canManage: false } })
    expect(await refusal(as("ada", ["gus"]))).toBe("INVALID_INPUT")
    expect(await refusal(as("ada", []))).toBe("INVALID_INPUT")
    expect(await refusal(as("ada", ["ann", "ann"]))).toBe("INVALID_INPUT")
  })

  it("settles what the host who left had asked, and needs a cancelled event back first", async () => {
    const { test, bookingId, eventId, key, ada } = await booked()
    await test.api.requestReschedule({ bookingId, eventId, answer: "maybe", comment: "Ill" }, test.as("ann"))
    expect((await test.api.getBooking({ bookingId, key }, guest)).viewer.mustAnswer).toBe(true)
    await test.api.updateEvent({ eventId, hosts: hostedBy("ben") }, ada)
    const { viewer, events } = await test.api.getBooking({ bookingId, key }, guest)
    expect(viewer.mustAnswer).toBe(false)
    expect(events[0]?.rescheduleRequest).toBeNull()
    await test.api.cancelEvent({ eventId }, ada)
    expect(await refusal(test.api.updateEvent({ eventId, hosts: hostedBy("cat") }, ada))).toBe("CONFLICT")
    const back = await test.api.updateEvent({ eventId, hosts: hostedBy("cat"), status: "scheduled" }, ada)
    expect(back.event).toMatchObject({ status: "scheduled", hosts: [{ userId: "cat" }] })
  })
})

describe("an event type's team", () => {
  it("shows its hosts and managers who is fixed or in a group, and nobody else", async () => {
    const test = await setupTeam()
    const hosts = [
      { userId: "ann", isFixed: true },
      { userId: "ben", group: "sales" }
    ]
    const id = await openTeam(test, hosts)
    const seenBy = async (as: object) => (await test.api.getEventType({ eventTypeId: id }, as)).eventType.hosts
    expect(await seenBy(test.as("ann"))).toMatchObject([
      { userId: "ann", isFixed: true, group: null },
      { userId: "ben", isFixed: false, group: "sales" }
    ])
    expect(await seenBy(guest)).toMatchObject([
      { userId: "ann", isFixed: null, group: null, email: null },
      { userId: "ben", isFixed: null, group: null, email: null }
    ])
  })

  it("refuses a team that can't work, also when only one part changes", async () => {
    const test = await setupTeam({}, { limits: { hostsPerEvent: 2, hostsPerEventType: 4 } })
    const open = async (hosts: EventTypeInput["hosts"], settings: Partial<EventTypeInput> = {}) =>
      refusal(openTeam(test, hosts, settings))
    const collective = { availabilityMethod: "collective" } as const
    expect(await open([{ userId: "ann", isFixed: true, group: "sales" }])).toBe("INVALID_INPUT")
    expect(await open([{ userId: "ann", isFixed: true }], collective)).toBe("INVALID_INPUT")
    expect(await open(hostedBy("ann", "ben", "cat"), collective)).toBe("INVALID_INPUT")
    expect(await open(hostedBy("ann", "ann"))).toBe("INVALID_INPUT")
    expect(await open(hostedBy("ann", "ben", "cat", "dan", "eli"))).toBe("INVALID_INPUT")
    const eventTypeId = await openTeam(test, [...hostedBy("ann", "ben"), { userId: "cat", group: "sales" }])
    expect(await refusal(test.api.updateEventType({ eventTypeId, ...collective }, test.as("ada")))).toBe(
      "INVALID_INPUT"
    )
    await test.forget()
    await test.api.updateEventType({ eventTypeId, hosts: hostedBy("ann", "ben"), ...collective }, test.as("ada"))
    expect(await test.sent("eventType.updated")).toMatchObject([
      { data: { changed: ["availabilityMethod", "hosts"], eventType: { availabilityMethod: "collective" } } }
    ])
  })

  it("keeps whose turn it is when a host's group or schedule changes", async () => {
    const test = await setupTeam(nineToTwelve)
    const id = await openTeam(test, hostedBy("ann", "ben"))
    expect((await bookAt(test, id, "09:00")).hosts).toEqual(["ann"])
    const hosts = [
      { userId: "ann", group: "sales" },
      { userId: "ben", group: "sales" }
    ]
    await test.api.updateEventType({ eventTypeId: id, hosts }, test.as("ada"))
    expect((await bookAt(test, id, "10:00")).hosts).toEqual(["ben"])
  })
})

describe("when people are free", () => {
  async function busyAnn() {
    const test = await setupTeam(nineToTwelve)
    const id = await openTeam(test, hostedBy("ann"), { bufferAfter: 15 })
    await bookAt(test, id, "10:00")
    return test
  }
  const free = async (test: TestApp, userIds: string[], extra: object = {}, as: object = test.as("ben")) =>
    (await test.api.getAvailability({ userIds, ...tuesday, ...extra }, as)).slots.map(({ startTime, endTime }) =>
      [startTime, endTime].map((time) => time.toISOString().slice(11, 16)).join(" to ")
    )

  it("returns each whole stretch, or slots of a length", async () => {
    const test = await busyAnn()
    expect(await free(test, ["ann"])).toEqual(["09:00 to 10:00", "11:15 to 12:00"])
    expect(await free(test, ["ben"])).toEqual(["09:00 to 12:00"])
    expect(await free(test, ["ann", "ben"], { durationMinutes: 30 })).toEqual([
      "09:00 to 09:30",
      "09:30 to 10:00",
      "11:15 to 11:45"
    ])
    // Theo has no hours, so he's free whenever he has nothing on.
    expect(await free(test, ["theo", "ann"])).toEqual(["09:00 to 10:00", "11:15 to 12:00"])
    expect(await free(test, ["theo"], { to: at("2027-01-05T06:00") })).toEqual(["00:00 to 06:00"])
  })

  it("counts what someone booked, also without signing in, and what the app says", async () => {
    const test = await setupTeam(nineToTwelve, {
      getBusyTimes: ({ userIds }) =>
        userIds.includes("dan")
          ? [{ userId: "dan", startTime: at("2027-01-05T08:00"), endTime: at("2027-01-05T09:30") }]
          : []
    })
    const id = await openTeam(test, hostedBy("ann", "cat"))
    await test.api.book({ eventTypeId: id, startTime: at("2027-01-05T09:00") }, test.as("ben"))
    await bookAt(test, id, "10:00", { name: "Ben", email: "Ben@acme.test" })
    expect(await free(test, ["ben"])).toEqual(["11:00 to 12:00"])
    expect(await free(test, ["dan"])).toEqual(["09:30 to 12:00"])
  })

  it("answers about colleagues only, and the app's server about anyone", async () => {
    const test = await busyAnn()
    const ask = async (userIds: string[], as: object) => refusal(free(test, userIds, {}, as))
    expect(await ask(["ann"], guest)).toBe("UNAUTHENTICATED")
    expect(await ask(["ann"], test.as("gus"))).toBe("FORBIDDEN")
    expect(await ask(["ann", "sam"], test.as("ben"))).toBe("FORBIDDEN")
    expect(await ask(["hal"], test.as("sam"))).toBe("FORBIDDEN")
    expect(await free(test, ["sam"], { to: at("2027-01-05T01:00") }, test.as("sam"))).toEqual(["00:00 to 01:00"])
    expect(await free(test, ["ann", "sam"], {}, {})).toEqual(["09:00 to 10:00", "11:15 to 12:00"])
  })

  it("asks the app's hook, and refuses what isn't about people", async () => {
    const test = await setupTeam(nineToTwelve, {
      hooks: {
        before: {
          getAvailability: ({ input }) => (input.userIds ? Promise.reject(new TypeError("Not about people.")) : input)
        }
      }
    })
    const ask = async (input: object) =>
      refusal(test.api.getAvailability({ ...tuesday, ...input } as never, test.as("ben")))
    expect(await refusal(free(test, ["ann"]))).toBe("REJECTED_BY_HOOK")
    expect(await ask({})).toBe("INVALID_INPUT")
    expect(await ask({ userIds: [] })).toBe("INVALID_INPUT")
    expect(await ask({ userIds: ["ann"], eventTypeId: "x" })).toBe("INVALID_INPUT")
    expect(await ask({ userIds: ["ann"], hostId: "ann" })).toBe("INVALID_INPUT")
    expect(await ask({ eventTypeId: "x", durationMinutes: 30 })).toBe("INVALID_INPUT")
  })
})

describe("fifty hosts", () => {
  const crowd = Array.from({ length: 50 }, (_, index) => ({
    id: `host${String(index).padStart(2, "0")}`,
    name: `Host ${index}`,
    email: `host${index}@acme.test`,
    orgId: "acme"
  }))
  const ids = crowd.map(({ id }) => id)

  it("take as many queries as one, and any call stays under D1's 50", async () => {
    const test = setup(adminSeesAll, { people: crowd })
    await giveHours(test, ids)
    const one = await openTeam(test, hostedBy("host00"))
    const fifty = await openTeam(test, hostedBy(...ids), { availabilityMethod: "maxFairness" })
    const groups = ids.map((userId, index) => ({ userId, group: `g${index % 10}` }))
    const ten = await openTeam(test, groups)
    const counted = limitQueries(test.database)
    const ask = async (eventTypeId: string) => (await counted(async () => times(test, eventTypeId))).queries
    expect(await ask(fifty)).toBe(await ask(one))
    expect((await counted(async () => bookAt(test, fifty, "09:00"))).queries).toBeLessThanOrEqual(21)
    const { result: made, queries } = await counted(async () => bookAt(test, ten, "10:00"))
    expect(made.hosts).toHaveLength(10)
    expect(queries).toBeLessThanOrEqual(45)
    // Each of them last had a turn at another time, so no two get theirs back in one statement.
    for (const [index, userId] of ids.entries()) {
      const lastTurnAt = new Date(at("2027-01-01T00:00").getTime() + index)
      await test.db.updateMany({
        model: eventTypeHostModel,
        where: [{ field: "userId", value: userId }],
        update: { lastTurnAt }
      })
    }
    const calls = [
      async () =>
        test.api.updateEvent({ eventId: made.eventId, hosts: hostedBy(...ids.slice(20, 30)) }, test.as("ada")),
      async () => test.api.cancelEvent({ eventId: made.eventId }, test.as("ada")),
      async () => test.api.updateEvent({ eventId: made.eventId, status: "scheduled" }, test.as("ada")),
      async () => test.api.cancelBooking({ bookingId: made.bookingId, key: made.key }, guest)
    ]
    const taken = []
    for (const call of calls) {
      taken.push((await counted<unknown>(call)).queries)
    }
    // That leaves two for finding out who's signed in.
    expect(taken.filter((queries) => queries > 48)).toEqual([])
  })
})
