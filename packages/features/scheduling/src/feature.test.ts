// Scheduling over HTTP, on Cloudflare D1's free plan, and next to other features.
import type { SubjectRef } from "better-apps"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { z } from "zod"
import { at, guest, limitQueries, openForBooking, setup, stopTheClock, visitor } from "../test/app.js"
import { browser } from "../test/browser.js"
import { groupByDay } from "./groupByDay.js"
import { scheduling, schedulingSubjectTypes, type SchedulingEventData } from "./index.js"

stopTheClock()

const ten = at("2027-01-05T10:00")

describe("over HTTP", () => {
  it("answers each call at its own address, as JSON", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { client, asked } = browser(test)
    const { scheduling: api } = client
    const { slots } = await api.getAvailability({
      eventTypeId: [eventTypeId],
      from: "2027-01-05T00:00:00Z",
      to: "2027-01-06T00:00:00Z"
    })
    expect(slots[0]).toEqual({
      startTime: "2027-01-05T09:00:00.000Z",
      endTime: "2027-01-05T09:30:00.000Z",
      eventTypeId,
      seatsLeft: 1
    })
    const booked = await api.book({
      eventTypeId,
      startTime: slots[0]!.startTime,
      ...visitor,
      idempotencyKey: crypto.randomUUID()
    })
    const about = { bookingId: booked.booking.id, key: booked.key ?? "" }
    const eventId = booked.events[0]!.id
    await api.getBooking(about)
    await api.updateBooking({ ...about, name: "Victor" })
    await api.rescheduleBooking({ ...about, eventId, startTime: slots[3]!.startTime })
    await api.cancelBookingEvent({ ...about, eventId })
    await api.cancelBooking(about)
    expect(asked()).toEqual([
      "GET /availability",
      "POST /bookings",
      "GET /bookings/:id",
      "PATCH /bookings/:id",
      "PUT /bookings/:id/events/:id/time",
      "PUT /bookings/:id/events/:id/cancellation",
      "PUT /bookings/:id/cancellation"
    ])
  })

  it("has an address for each call about an event", async () => {
    const test = setup()
    const { client, asked } = browser(test, "maya")
    const { scheduling: api } = client
    const input = { title: "Beginner epee", startTime: ten.toISOString(), durationMinutes: 60 }
    const { event } = await api.createEvent(input)
    expect(event).toMatchObject({ eventTypeId: null, startTime: ten.toISOString(), coming: 0 })
    const eventId = event.id
    const { bookings } = await api.invite({ eventId, people: [{ email: "ann@client.test" }] })
    const { attendees } = await api.listAttendees({ eventId, status: ["invited"], answer: "none" })
    expect(attendees).toHaveLength(1)
    await api.markAttendance({ eventId, attendees: [{ bookingId: bookings[0]!.id, attended: true }] })
    const came = async (attended: boolean | "none") => (await api.listAttendees({ eventId, attended })).attendees.length
    expect([await came(true), await came(false), await came("none")]).toEqual([1, 0, 0])
    expect((await api.listAttendees({ eventId, answer: ["no", "maybe"] })).attendees).toEqual([])
    const { keys } = await test.api.getBookingKeys({ bookingIds: [bookings[0]!.id] })
    const answer = { bookingId: bookings[0]!.id, key: keys[bookings[0]!.id]!, answer: "yes" } as const
    expect(await browser(test).client.scheduling.answerInvitation(answer)).toMatchObject({
      booking: { status: "confirmed" }
    })
    await api.updateEvent({ eventId, capacity: 8 })
    await api.cancelEvent({ eventId, reason: "Closed" })
    expect(asked()).toEqual([
      "POST /events",
      "POST /events/:id/invitations",
      "GET /events/:id/attendees",
      "PATCH /events/:id/attendees",
      ...Array.from({ length: 4 }, () => "GET /events/:id/attendees"),
      "PATCH /events/:id",
      "PUT /events/:id/cancellation"
    ])
  })

  it("reads what a list asks for from the address", async () => {
    const test = setup({ metadata: { event: z.object({ room: z.string() }) } })
    const { id: eventTypeId } = await openForBooking(test)
    const { events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    await test.api.updateEvent({ eventId: events[0]!.id, metadata: { room: "A & B" } }, test.as("maya"))
    const { scheduling: api } = browser(test, "maya").client
    const list = async (room: string) =>
      (await api.listEvents({ metadata: { room }, status: ["scheduled", "cancelled"], mine: true, limit: 5 })).events
    expect(await list("A & B")).toHaveLength(1)
    expect(await list("A")).toHaveLength(0)
    expect((await api.listBookings()).bookings).toHaveLength(1)
    const { schedules } = await api.listSchedules()
    expect(await api.deleteSchedule({ scheduleId: schedules[0]!.id }).catch(({ code }: { code: string }) => code)).toBe(
      "CONFLICT"
    )
  })
})

describe("on Cloudflare D1's free plan", () => {
  it("does every call in 50 queries", async () => {
    const test = setup({ canViewBooking: ({ actor }) => actor.roles.includes("admin") })
    const { id: eventTypeId } = await openForBooking(test, {
      reminders: [{ minutesBeforeEvent: 60, recipient: "attendees" }]
    })
    const counted = limitQueries(test.database)
    const maya = test.as("maya")
    const { result: booked } = await counted(async () =>
      test.api.book({ eventTypeId, startTime: ten, idempotencyKey: crypto.randomUUID() }, test.as("sam"))
    )
    const about = { bookingId: booked.booking.id, eventId: booked.events[0]!.id }
    const calls = [
      async () => test.api.requestReschedule({ ...about, answer: "maybe" }, maya),
      async () => test.api.answerBookingEvent({ ...about, answer: "yes" }, test.as("sam")),
      async () => test.api.rescheduleBooking({ ...about, startTime: at("2027-01-06T10:00") }, test.as("sam")),
      async () => test.api.updateEvent({ eventId: about.eventId, startTime: at("2027-01-07T10:00") }, maya),
      async () => test.api.updateBooking({ bookingId: about.bookingId, name: "Sam R." }, test.as("ada")),
      async () => test.api.cancelEvent({ eventId: about.eventId }, maya),
      async () => test.api.updateEvent({ eventId: about.eventId, status: "scheduled" }, maya),
      async () => test.api.cancelBooking({ bookingId: about.bookingId }, test.as("sam"))
    ]
    for (const call of calls) {
      expect((await counted<unknown>(call)).queries).toBeLessThanOrEqual(45)
    }
  })
})

describe("next to other features", () => {
  it("lets them attach to what someone can see", async () => {
    const test = setup({ canViewBooking: ({ actor }) => actor.roles.includes("desk") })
    const { id: eventTypeId } = await openForBooking(test)
    const hidden = await openForBooking(test, { isPublic: false })
    const { booking, events } = await test.api.book({ eventTypeId, startTime: ten }, test.as("sam"))
    const { subjects } = test.app
    const about = (subjectType: string, subjectId: string): SubjectRef => ({ subjectType, subjectId })
    const [aBooking, anEvent] = [
      about(schedulingSubjectTypes.booking, booking.id),
      about(schedulingSubjectTypes.event, events[0]!.id)
    ]
    const sees = async (ref: SubjectRef) =>
      subjects.canViewMany(
        ["maya", "sam", "priya", "theo", "gus"].map((userId) => ({ ...ref, actor: test.identity.actor(userId) }))
      )
    expect(await sees(aBooking)).toEqual([true, true, true, false, false])
    expect(await sees(anEvent)).toEqual([true, true, true, false, false])
    expect(await sees(about(schedulingSubjectTypes.eventType, hidden.id))).toEqual([true, false, true, true, false])
    expect(await subjects.getOrgIds([aBooking, anEvent, about(schedulingSubjectTypes.event, "gone")])).toEqual([
      "acme",
      "acme",
      null
    ])
    expect(await subjects.isPublic(about(schedulingSubjectTypes.eventType, eventTypeId))).toBe(true)
    expect(await subjects.isPublic(about(schedulingSubjectTypes.eventType, hidden.id))).toBe(false)
    expect(await subjects.isPublic(aBooking)).toBe(false)
  })

  it("asks about many things at once with no more values in a statement than D1 takes", async () => {
    const test = setup({
      canView: ({ orgId }) => orgId === "acme" && [{ hostId: ["theo", "priya"] }, { hostId: "maya" }],
      canViewBooking: () => ({ hostId: ["theo", "priya"] })
    })
    const made = await Promise.all(
      Array.from({ length: 55 }, async () => test.api.createEventType({ title: "Private lesson" }, test.as("maya")))
    )
    const { id: eventTypeId } = await openForBooking(test)
    const { booking, events } = await test.api.book({ eventTypeId, startTime: ten }, test.as("sam"))
    const actor = test.identity.actor("maya")
    const counted = limitQueries(test.database)
    const sees = async (subjectType: string, ids: readonly string[]) =>
      (
        await counted(async () =>
          test.app.subjects.canViewMany(ids.map((subjectId) => ({ subjectType, subjectId, actor })))
        )
      ).result
    const { eventType, event, booking: aBooking } = schedulingSubjectTypes
    const gone = Array.from({ length: 54 }, () => crypto.randomUUID())
    expect(
      await sees(
        eventType,
        made.map(({ eventType: { id } }) => id)
      )
    ).toEqual(made.map(() => true))
    expect(await sees(event, [events[0]!.id, ...gone])).toEqual([true, ...gone.map(() => false)])
    expect(await sees(aBooking, [booking.id, ...gone])).toEqual([true, ...gone.map(() => false)])
  })

  it("types its messages by the app's own schemas", () => {
    const feature = scheduling({ additionalFields: z.object({ goal: z.string() }) })
    type Sent = NonNullable<(typeof feature)["events"]["booking.confirmed"]["~data"]>
    expectTypeOf<Sent["booking"]["additionalFields"]>().toEqualTypeOf<{ goal: string } | null>()
    expectTypeOf<Sent["events"][number]["startTime"]>().toEqualTypeOf<string>()
    expectTypeOf<SchedulingEventData["eventType.removed"]>().toEqualTypeOf<{ eventTypeId: string; orgId: string }>()
  })
})

describe("groupByDay", () => {
  it("has every day of a month, and puts each slot on the visitor's date", () => {
    const slots = ["2027-01-05T23:30:00Z", "2027-01-06T09:00:00Z"].map((startTime) => ({ startTime }))
    const days = groupByDay(slots, {
      from: "2027-01-04T23:00:00Z",
      to: "2027-01-07T23:00:00Z",
      timeZone: "Europe/Paris"
    })
    expect(days).toEqual([
      { date: "2027-01-05", slots: [] },
      { date: "2027-01-06", slots },
      { date: "2027-01-07", slots: [] }
    ])
  })
})
