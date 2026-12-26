import { describe, expect, it, vi } from "vite-plus/test"
import { z } from "zod"
import { at, guest, openForBooking, refusal, setup, stopTheClock, visitor, type TestApp } from "../test/app.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")

async function booked(settings: Parameters<typeof openForBooking>[1] = {}, test: TestApp = setup()) {
  const { id: eventTypeId } = await openForBooking(test, { location: "Room 2", ...settings })
  const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
  await test.forget()
  return { test, eventTypeId, bookingId: booking.id, eventId: events[0]!.id, key: key ?? "", maya: test.as("maya") }
}

describe("getEvent", () => {
  it("shows its hosts everything, and hides it from people who aren't in it", async () => {
    const { test, eventId, bookingId, maya } = await booked()
    expect(await test.api.getEvent({ eventId }, maya)).toMatchObject({
      event: { status: "scheduled", location: "Room 2", booking: { id: bookingId, name: "Vic Visitor" } },
      viewer: { role: "host", canManage: true, bookingId: null }
    })
    expect(await refusal(test.api.getEvent({ eventId }, test.as("theo")))).toBe("NOT_FOUND")
    expect(await refusal(test.api.getEvent({ eventId }, guest))).toBe("UNAUTHENTICATED")
  })

  it("shows someone the app lets look the time, and not the room or the hosts' addresses", async () => {
    const test = setup({ canViewBooking: ({ actor }) => actor.roles.includes("desk") && { hostId: "maya" } })
    const { eventId, bookingId } = await booked({}, test)
    const { event, viewer } = await test.api.getEvent({ eventId }, test.as("priya"))
    expect(event).toMatchObject({ location: null, hosts: [{ name: "Maya Chen", email: null, timeZone: null }] })
    expect(viewer).toMatchObject({ role: null, canManage: false })
    expect((await test.api.getBooking({ bookingId }, test.as("priya"))).events[0]).toMatchObject({ canCancel: false })
    expect(await refusal(test.api.cancelBooking({ bookingId }, test.as("priya")))).toBe("FORBIDDEN")
    expect(await refusal(test.api.updateEvent({ eventId, title: "Mine" }, test.as("priya")))).toBe("FORBIDDEN")
  })

  it("hides the hosts' addresses from whoever booked when the event type says so", async () => {
    const { test, bookingId, key } = await booked({ hideHostEmail: true })
    const { events } = await test.api.getBooking({ bookingId, key }, guest)
    expect(events[0]).toMatchObject({ location: "Room 2", hosts: [{ email: null, timeZone: "Europe/London" }] })
  })
})

describe("updateEvent", () => {
  it("changes one event alone, and tells everyone what changed", async () => {
    const { test, eventId, eventTypeId, maya } = await booked()
    const { event } = await test.api.updateEvent(
      { eventId, title: "Long call", location: "Room 5", reason: "Moved rooms" },
      maya
    )
    expect(event).toMatchObject({ title: "Long call", location: "Room 5", reason: "Moved rooms", sequence: 2 })
    expect(await test.sent()).toMatchObject([
      {
        type: "event.updated",
        data: {
          changed: ["location", "title"],
          previousLocation: "Room 2",
          reason: "Moved rooms",
          people: [{ email: "vic@client.test" }]
        }
      }
    ])
    expect((await test.api.getEventType({ eventTypeId }, maya)).eventType).toMatchObject({
      title: "Intro call",
      location: "Room 2"
    })
    await test.forget()
    await test.api.updateEvent({ eventId, title: "Long call" }, maya)
    expect(await test.sent()).toEqual([])
  })

  it("moves everyone, reads a local time in the event's zone, and says what the host has then", async () => {
    const { test, eventId, eventTypeId, maya, bookingId, key } = await booked()
    const other = await test.api.book({
      eventTypeId,
      startTime: at("2027-07-06T10:00"),
      person: { name: "Kim" },
      allowConflicts: true
    })
    await test.forget()
    const moved = await test.api.updateEvent({ eventId, startTime: "2027-07-06T11:00", durationMinutes: 60 }, maya)
    // Eleven in London is ten in UTC in July.
    expect(moved.event).toMatchObject({ startTime: at("2027-07-06T10:00"), endTime: at("2027-07-06T11:00") })
    expect(moved.overlaps).toMatchObject([{ userId: "maya", eventId: other.events[0]!.id }])
    expect((await test.sent()).map(({ type }) => type)).toEqual(["event.updated", "event.rescheduled"])
    const { events } = await test.api.getBooking({ bookingId, key }, guest)
    expect(events[0]).toMatchObject({ startTime: at("2027-07-06T10:00"), canCancel: true })
  })

  it("refuses a time that's passed, one that isn't there, and one that lasts too long", async () => {
    const { test, eventId, maya } = await booked()
    const update = async (input: object) => refusal(test.api.updateEvent({ eventId, ...input }, maya))
    expect(await update({ startTime: at("2027-01-04T07:00") })).toBe("CLOSED")
    expect(await update({ startTime: "2027-03-28T01:30" })).toBe("INVALID_INPUT")
    expect(await update({ durationMinutes: 15 * 24 * 60 })).toBe("INVALID_INPUT")
    expect(await update({ status: "cancelled" })).toBe("INVALID_INPUT")
    await test.goTo(at("2027-01-05T10:05"))
    expect(await update({ title: "Late" })).toBe("CLOSED")
  })

  it("brings a cancelled event back with everyone who was in it", async () => {
    const { test, eventId, bookingId, maya, key } = await booked()
    await test.api.cancelEvent({ eventId, reason: "Snow" }, maya)
    expect(await refusal(test.api.updateEvent({ eventId, startTime: eleven }, maya))).toBe("CONFLICT")
    await test.forget()
    const back = await test.api.updateEvent({ eventId, status: "scheduled", startTime: eleven }, maya)
    expect(back.event).toMatchObject({ status: "scheduled", startTime: eleven, endedBy: null })
    expect((await test.api.getBooking({ bookingId, key }, guest)).booking.status).toBe("confirmed")
    expect((await test.sent()).map(({ type }) => type)).toEqual(["event.updated", "event.rescheduled"])
  })

  it("doesn't bring back an event that nobody has a place in", async () => {
    const { test, eventId, bookingId, maya, key } = await booked()
    await test.api.cancelBooking({ bookingId, key }, guest)
    expect(await refusal(test.api.updateEvent({ eventId, status: "scheduled" }, maya))).toBe("CONFLICT")
  })

  it("keeps the app's own metadata, checked by its schema", async () => {
    const test = setup({ metadata: { event: z.object({ room: z.enum(["A", "B"]) }) } })
    const { id: eventTypeId } = await openForBooking(test)
    const { events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const eventId = events[0]!.id
    expect(events[0]?.metadata).toBeNull()
    const { event } = await test.api.updateEvent({ eventId, metadata: { room: "A" } }, test.as("maya"))
    expect(event.metadata).toEqual({ room: "A" })
    expect(await refusal(test.api.updateEvent({ eventId, metadata: { room: "C" as "A" } }, test.as("maya")))).toBe(
      "INVALID_INPUT"
    )
    expect((await test.api.listEvents({ metadata: { room: "A" } }, test.as("maya"))).events).toHaveLength(1)
    expect((await test.api.listEvents({ metadata: { room: ["B"] } }, test.as("maya"))).events).toEqual([])
  })
})

describe("cancelEvent", () => {
  it("cancels it for everyone, once", async () => {
    const { test, eventId, bookingId, maya, key } = await booked()
    const { event } = await test.api.cancelEvent({ eventId, reason: "Snow" }, maya)
    expect(event).toMatchObject({ status: "cancelled", reason: "Snow", endedBy: { type: "user", userId: "maya" } })
    await test.api.cancelEvent({ eventId, reason: "Again" }, maya)
    expect(await test.sent()).toMatchObject([
      {
        type: "event.cancelled",
        data: { reason: "Snow", people: [{ name: "Vic Visitor", previousStatus: "confirmed" }] }
      }
    ])
    const { booking, events } = await test.api.getBooking({ bookingId, key }, guest)
    expect(booking.status).toBe("cancelled")
    expect(events[0]).toMatchObject({ reason: "Snow", canCancel: false, canReschedule: false })
    expect(await refusal(test.api.cancelEvent({ eventId }, test.as("sam")))).toBe("NOT_FOUND")
  })
})

describe("reminders", () => {
  const reminders = [
    { minutesBeforeEvent: 60, recipient: "attendees" },
    { minutesBeforeEvent: 60, recipient: "hosts" },
    { minutesAfterEvent: 30, recipient: "attendees" }
  ] as const

  it("sends each one once when it's due", async () => {
    const { test, eventId } = await booked({ reminders })
    await test.goTo(at("2027-01-05T08:59"))
    expect(await test.sent()).toEqual([])
    await test.goTo(at("2027-01-05T09:00"))
    expect((await test.sent("event.reminder")).map(({ data }) => data)).toMatchObject([
      { event: { id: eventId }, reminder: reminders[0], people: [{ email: "vic@client.test" }] },
      { reminder: reminders[1] }
    ])
    await test.goTo(at("2027-01-05T10:59"))
    expect(await test.sent("event.reminder")).toHaveLength(2)
    await test.goTo(at("2027-01-05T11:00"))
    expect((await test.sent("event.reminder"))[2]?.data).toMatchObject({ reminder: reminders[2] })
    await test.goTo(at("2027-01-06T11:00"))
    expect(await test.sent("event.reminder")).toHaveLength(3)
  })

  it("still sends one when the event changes after it was due and before a run got to it", async () => {
    const { test, eventId, maya } = await booked({ reminders: [reminders[0]] })
    await test.forget()
    vi.setSystemTime(at("2027-01-05T09:01"))
    await test.api.updateEvent({ eventId, title: "Bring your notes" }, maya)
    expect((await test.sent("event.reminder")).map(({ data }) => data)).toMatchObject([
      { event: { title: "Bring your notes" }, reminder: reminders[0] }
    ])
    await test.goTo(at("2027-01-05T09:30"))
    expect(await test.sent("event.reminder")).toHaveLength(1)
  })

  it("sends none for the old time when the event moves before a run got to it", async () => {
    const { test, eventId, maya } = await booked({ reminders: [reminders[0]] })
    await test.forget()
    vi.setSystemTime(at("2027-01-05T09:01"))
    await test.api.updateEvent({ eventId, startTime: at("2027-01-05T14:00") }, maya)
    expect(await test.sent("event.reminder")).toEqual([])
    await test.goTo(at("2027-01-05T13:00"))
    expect(await test.sent("event.reminder")).toHaveLength(1)
  })

  it("follows an event that moves and moves back, without sending twice", async () => {
    const { test, eventId, maya } = await booked({ reminders: [reminders[0]] })
    await test.api.updateEvent({ eventId, startTime: at("2027-01-06T10:00") }, maya)
    await test.goTo(at("2027-01-05T09:00"))
    expect(await test.sent("event.reminder")).toEqual([])
    await test.api.updateEvent({ eventId, startTime: at("2027-01-05T14:00") }, maya)
    await test.api.updateEvent({ eventId, startTime: at("2027-01-06T10:00") }, maya)
    await test.goTo(at("2027-01-05T13:00"))
    expect(await test.sent("event.reminder")).toEqual([])
    await test.goTo(at("2027-01-06T09:00"))
    expect(await test.sent("event.reminder")).toHaveLength(1)
  })

  it("says nothing about an event that was cancelled, or that started while nothing ran", async () => {
    const cancelled = await booked({ reminders })
    await cancelled.test.api.cancelEvent({ eventId: cancelled.eventId }, cancelled.maya)
    await cancelled.test.forget()
    await cancelled.test.goTo(at("2027-01-07T00:00"))
    expect(await cancelled.test.sent()).toEqual([])
  })

  it("leaves out what's about to start once it has, and still sends the one for afterwards", async () => {
    const { test } = await booked({ reminders })
    await test.goTo(at("2027-01-05T12:00"))
    expect((await test.sent("event.reminder")).map(({ data }) => (data as { reminder: unknown }).reminder)).toEqual([
      reminders[2]
    ])
  })
})
