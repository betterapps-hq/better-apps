// What an app sets up: its hooks, its calendar, its rules, and the mistakes it can make with them.
import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import {
  at,
  guest,
  openForBooking,
  refusal,
  setup,
  stopTheClock,
  visitor,
  weekdays,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { SchedulingError } from "./index.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")
const oneDay = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }

describe("before hooks", () => {
  it("run before each change, with what it's about, and can refuse it", async () => {
    const seen: string[] = []
    const say =
      (name: string) =>
      <Input extends object>({ input }: { input: Input }) => {
        seen.push(name)
        if ("reason" in input && input.reason === "Because") {
          throw new SchedulingError("FORBIDDEN", "Give a real reason.")
        }
        return input
      }
    const test = setup({
      hooks: {
        before: {
          createSchedule: say("createSchedule"),
          updateSchedule: say("updateSchedule"),
          createEventType: say("createEventType"),
          updateEventType: say("updateEventType"),
          getAvailability: say("getAvailability"),
          book: say("book"),
          updateBooking: say("updateBooking"),
          requestReschedule: say("requestReschedule"),
          answerBookingEvent: say("answerBookingEvent"),
          rescheduleBooking: say("rescheduleBooking"),
          updateEvent: say("updateEvent"),
          cancelEvent: say("cancelEvent"),
          cancelBookingEvent: say("cancelBookingEvent"),
          cancelBooking: say("cancelBooking")
        }
      }
    })
    const maya = test.as("maya")
    const { id: eventTypeId } = await openForBooking(test)
    const { schedules } = await test.api.listSchedules({}, maya)
    await test.api.updateSchedule({ scheduleId: schedules[0]!.id, name: "Mornings" }, maya)
    await test.api.updateEventType({ eventTypeId, title: "Longer call" }, maya)
    await test.api.getAvailability({ eventTypeId, ...oneDay }, guest)
    const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const about = { bookingId: booking.id, key: key ?? "" }
    const eventId = events[0]!.id
    await test.api.updateBooking({ ...about, name: "Victor" }, guest)
    await test.api.requestReschedule({ bookingId: booking.id, eventId, answer: "maybe" }, maya)
    await test.api.answerBookingEvent({ ...about, eventId, answer: "yes" }, guest)
    await test.api.rescheduleBooking({ ...about, eventId, startTime: eleven }, guest)
    await test.api.updateEvent({ eventId, location: "Room 4" }, maya)
    expect(await refusal(test.api.cancelEvent({ eventId, reason: "Because" }, maya))).toBe("FORBIDDEN")
    expect(await refusal(test.api.cancelBookingEvent({ ...about, eventId, reason: "Because" }, guest))).toBe(
      "FORBIDDEN"
    )
    await test.api.cancelBooking(about, guest)
    expect(seen).toEqual([
      "createSchedule",
      "createEventType",
      "updateSchedule",
      "updateEventType",
      "getAvailability",
      "book",
      "updateBooking",
      "requestReschedule",
      "answerBookingEvent",
      "rescheduleBooking",
      "updateEvent",
      "cancelEvent",
      "cancelBookingEvent",
      "cancelBooking"
    ])
  })

  it("run before an event is made, answered and marked too", async () => {
    const seen: string[] = []
    const say =
      (name: string) =>
      <Input extends object>({ input }: { input: Input }) => {
        seen.push(name)
        return input
      }
    const test = setup({
      hooks: {
        before: {
          createEvent: say("createEvent"),
          invite: say("invite"),
          answerInvitation: say("answerInvitation"),
          markAttendance: say("markAttendance"),
          book: say("book")
        }
      }
    })
    const maya = test.as("maya")
    const { event } = await test.api.createEvent({ title: "Class", startTime: ten, durationMinutes: 60 }, maya)
    const eventId = event.id
    await test.api.invite({ eventId, people: [{ userId: "sam" }] }, maya).catch(() => null)
    const { bookings } = await test.api.invite({ eventId, people: [{ userId: "priya" }] }, maya)
    await test.api.answerInvitation({ bookingId: bookings[0]!.id, answer: "yes" }, test.as("priya"))
    await test.api.markAttendance({ eventId, attendees: [{ bookingId: bookings[0]!.id, attended: true }] }, maya)
    await test.api.book({ eventId, person: visitor }, maya)
    expect(seen.filter((name, index) => seen.indexOf(name) === index)).toEqual([
      "createEvent",
      "invite",
      "answerInvitation",
      "markAttendance",
      "book"
    ])
  })

  it("can say who a booking is for, also when the caller has a place there", async () => {
    let person: { userId: string } | { name: string; email: string } | undefined
    const test = setup({
      hooks: { before: { book: ({ input }) => ({ ...input, ...(person && { person }) }) } }
    }) as TestApp
    const maya = test.as("maya")
    const { event } = await test.api.createEvent(
      { title: "Open fencing", isPublic: true, capacity: 10, startTime: ten, durationMinutes: 60 },
      maya
    )
    const book = async () => (await test.api.book({ eventId: event.id }, test.as("theo"))).booking
    const own = await book()
    expect(own.userId).toBe("theo")
    person = { userId: "maya" }
    const hers = await book()
    expect(hers).toMatchObject({ userId: "maya" })
    // She has a place now, and keeps it.
    expect((await book()).id).toBe(hers.id)
    person = { name: "Kim", email: "kim@client.test" }
    expect(await book()).toMatchObject({ userId: null, name: "Kim" })
    person = undefined
    expect((await book()).id).toBe(own.id)
    await checkEverything(test)
  })

  it("have the app's own fields as its schema returned them, and can change those too", async () => {
    const minutes = z.object({ minutes: z.string().transform(Number), source: z.string().default("web") })
    type Minutes = { metadata?: { minutes: number; source: string } | undefined }
    const longer = <Input extends Minutes>({ input }: { input: Input }): Input => ({
      ...input,
      metadata: input.metadata && { ...input.metadata, minutes: Number(input.metadata.minutes.toFixed()) + 1 }
    })
    const test = setup({
      additionalFields: z.object({ seats: z.string().transform(Number), source: z.string().default("web") }),
      metadata: { eventType: minutes, event: minutes },
      hooks: {
        before: {
          createEventType: longer,
          updateEventType: longer,
          updateEvent: longer,
          book: ({ input }) => {
            if ((input.additionalFields?.seats ?? 0) > 4) {
              throw new SchedulingError("FORBIDDEN", "Four at most.")
            }
            return input
          },
          updateBooking: ({ input: { additionalFields, ...input } }) => ({
            ...input,
            additionalFields: additionalFields && { ...additionalFields, seats: additionalFields.seats * 2 }
          })
        }
      }
    })
    const maya = test.as("maya")
    await test.api.createSchedule(
      { name: "Mornings", timeZone: "Europe/London", hours: weekdays, isDefault: true },
      maya
    )
    const made = await test.api.createEventType({ title: "Call", isPublic: true, metadata: { minutes: "5" } }, maya)
    const eventTypeId = made.eventType.id
    const typeMetadata = async () => (await test.api.getEventType({ eventTypeId }, maya)).eventType.metadata
    expect(await typeMetadata()).toEqual({ minutes: 6, source: "web" })
    await test.api.updateEventType({ eventTypeId, metadata: { minutes: "8", source: "desk" } }, maya)
    expect(await typeMetadata()).toEqual({ minutes: 9, source: "desk" })
    const input = { eventTypeId, startTime: ten, ...visitor }
    const book = async (fields: object) => test.api.book({ ...input, additionalFields: fields as never }, guest)
    expect(await refusal(book({ seats: "5" }))).toBe("FORBIDDEN")
    expect(await refusal(book({ seats: 2 }))).toBe("INVALID_INPUT")
    const { booking, events, key } = await book({ seats: "2" })
    expect(booking.additionalFields).toEqual({ seats: 2, source: "web" })
    const about = { bookingId: booking.id, key: key ?? "" }
    const changed = await test.api.updateBooking({ ...about, additionalFields: { seats: "3" } }, guest)
    expect(changed.booking.additionalFields).toEqual({ seats: 6, source: "web" })
    // What isn't sent stays as it is, and no hook doubles it again.
    const renamed = await test.api.updateBooking({ ...about, name: "Victor" }, guest)
    expect(renamed.booking).toMatchObject({ name: "Victor", additionalFields: { seats: 6 } })
    const { event } = await test.api.updateEvent({ eventId: events[0]!.id, metadata: { minutes: "1" } }, maya)
    expect(event.metadata).toEqual({ minutes: 2, source: "web" })
  })

  it("have to return the app's own fields as JSON", async () => {
    const test = setup({
      additionalFields: z.object({ goal: z.string() }),
      hooks: { before: { book: ({ input }) => ({ ...input, additionalFields: { goal: new Date() } as never }) } }
    })
    const { id: eventTypeId } = await openForBooking(test)
    const input = { eventTypeId, startTime: ten, ...visitor, additionalFields: { goal: "Learn" } }
    await expect(test.api.book(input, guest)).rejects.toThrow("as an object of JSON")
  })

  it("can narrow what someone finds, also while a booking moves", async () => {
    const titles: string[][] = []
    const test = setup({
      hooks: {
        before: {
          getAvailability: ({ input, eventTypes }) => {
            titles.push(eventTypes.map(({ title }) => title))
            return { ...input, to: new Date(new Date(input.from).getTime() + 10 * 3_600_000) }
          }
        }
      }
    })
    const { id: eventTypeId } = await openForBooking(test)
    const { slots } = await test.api.getAvailability({ eventTypeId, ...oneDay }, guest)
    expect(slots.at(-1)?.startTime).toEqual(at("2027-01-05T09:30"))
    const { booking, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    // It isn't public any more, and whoever booked can still move.
    await test.api.updateEventType({ eventTypeId, isPublic: false }, test.as("maya"))
    const moving = { eventTypeId, ...oneDay, bookingId: booking.id, key: key ?? "" }
    expect((await test.api.getAvailability(moving, guest)).slots).toHaveLength(2)
    expect(titles).toEqual([["Intro call"], ["Intro call"]])
  })
})

describe("the app's calendar", () => {
  it("is in the way of a move too, and a host sees when", async () => {
    const test = setup({
      getBusyTimes: ({ userIds }) =>
        userIds.map((userId) => ({ userId, startTime: "2027-01-05T11:00:00Z", endTime: "2027-01-05T12:00:00Z" }))
    })
    const { id: eventTypeId } = await openForBooking(test)
    const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const move = { bookingId: booking.id, eventId: events[0]!.id, startTime: eleven }
    expect(await refusal(test.api.rescheduleBooking({ ...move, key: key ?? "" }, guest))).toBe("TAKEN")
    const { overlaps } = await test.api.updateEvent({ eventId: move.eventId, startTime: eleven }, test.as("maya"))
    expect(overlaps).toEqual([
      {
        userId: "maya",
        resourceId: null,
        startTime: eleven,
        endTime: at("2027-01-05T12:00"),
        eventId: null,
        title: null,
        forEventId: move.eventId
      }
    ])
  })
})

describe("the app's mistakes", () => {
  it("shows event types by who hosts them, and finds a rule's mistakes", async () => {
    const list = async (filter: object) => {
      const test = setup({ canView: () => filter })
      await openForBooking(test, { title: "Maya's", isPublic: false })
      await openForBooking(test, { title: "Theo's", isPublic: false }, { hostId: "theo" })
      const { eventTypes } = await test.api.listEventTypes({}, test.as("priya"))
      return eventTypes.map(({ title }) => title)
    }
    expect(await list({ hostId: "theo" })).toEqual(["Theo's"])
    expect(await list({ hostId: [] })).toEqual([])
    await expect(list({ hostId: undefined })).rejects.toThrow("`hostId` is undefined")
    await expect(list({ metadata: { studio: undefined } })).rejects.toThrow("`metadata.studio` is undefined")
    await expect(list({ hostID: "theo" })).rejects.toThrow("can't have `hostID`")
  })

  it("asks server code to say whose hours it makes", async () => {
    const test = setup()
    const hours = { name: "Mornings", timeZone: "Europe/London", hours: {}, isDefault: true }
    expect(await refusal(test.api.createSchedule(hours))).toBe("INVALID_INPUT")
    expect((await test.api.createSchedule({ ...hours, userId: "maya" })).schedule.userId).toBe("maya")
  })

  it("refuses a schema that returns something JSON can't keep", async () => {
    const test = setup({ additionalFields: z.object({ since: z.coerce.date() }) })
    const { id: eventTypeId } = await openForBooking(test)
    const input = { eventTypeId, startTime: ten, ...visitor, additionalFields: { since: "2020-01-01" } }
    await expect(test.api.book(input, guest)).rejects.toThrow("has to return JSON")
  })
})
