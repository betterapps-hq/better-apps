// What a feature that hears every event gets of scheduling's messages.
import { describe, expect, it } from "vite-plus/test"
import { at, guest, openForBooking, setup, stopTheClock, visitor } from "../test/app.js"
import { schedulingSubjectTypes } from "./index.js"

stopTheClock()

const ten = at("2027-01-05T10:00")

describe("a feature that hears every event", () => {
  it("hears which organization a booking, an event, a series and an event type are in, for everyone there", async () => {
    const test = setup()
    const maya = test.as("maya")
    const { id: eventTypeId } = await openForBooking(test)
    const { booking } = await test.api.book({ eventTypeId, startTime: ten, ...visitor })
    await test.api.cancelBooking({ bookingId: booking.id })
    const { event } = await test.api.createEvent({ title: "Class", startTime: ten, durationMinutes: 60 }, maya)
    await test.api.updateEvent({ eventId: event.id, location: "Studio 2" }, maya)
    await test.api.createEvent(
      { title: "Course", startTime: at("2027-01-06T10:00"), durationMinutes: 60, recurrence: "FREQ=WEEKLY;COUNT=2" },
      maya
    )
    await test.sent()
    expect(test.heard.map(({ type, orgId, isRestricted }) => [type, orgId, isRestricted])).toEqual([
      ["eventType.created", "acme", false],
      ["booking.confirmed", "acme", false],
      ["booking.cancelled", "acme", false],
      ["event.created", "acme", false],
      ["event.updated", "acme", false],
      ["series.created", "acme", false]
    ])
    const { events } = test.heard[1]!.data as { events: { id: string }[] }
    const { series } = test.heard[5]!.data as { series: { id: string } }
    const toSubject = (kind: keyof typeof schedulingSubjectTypes, subjectId: string) => ({
      subjectType: schedulingSubjectTypes[kind],
      subjectId
    })
    const ofBooking = [toSubject("booking", booking.id), toSubject("event", events[0]!.id)]
    expect(test.heard.map(({ subjects }) => subjects)).toEqual([
      [toSubject("eventType", eventTypeId)],
      ofBooking,
      ofBooking,
      [toSubject("event", event.id)],
      [toSubject("event", event.id)],
      [toSubject("series", series.id)]
    ])
    // It gets everything that a handler for the message does.
    expect(test.heard[1]?.data).toEqual(test.delivered.find(({ type }) => type === "booking.confirmed")?.data)
  })

  it("hears of someone who works alone that it's in no organization", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, {}, { hostId: "hal" })
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    await test.sent()
    expect(test.heard.map(({ type, orgId }) => [type, orgId])).toEqual([
      ["eventType.created", null],
      ["booking.confirmed", null]
    ])
  })

  it("never hears of anyone's hours, nor of what a removal took", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    await test.sent()
    test.heard.length = 0
    await test.api.removeOrganization({ orgId: "acme" })
    await test.sent()
    const types = test.delivered.map(({ type }) => type)
    expect(types).toEqual(expect.arrayContaining(["schedule.created", "event.removed", "booking.removed"]))
    expect(test.heard).toEqual([])
  })

  it("has an example of each", () => {
    const without = Object.entries(setup().feature.events).filter(([, event]) => event.getOrgId && !event.example)
    expect(without).toEqual([])
  })
})
