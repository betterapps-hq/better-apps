import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { at, guest, openForBooking, refusal, setup, stopTheClock, visitor, type TestApp } from "../test/app.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")
const evening = at("2027-01-05T19:00")

/** An app in which Vic has booked a call with Maya for Tuesday at ten. */
async function booked(settings: Parameters<typeof openForBooking>[1] = {}, test: TestApp = setup()) {
  const { id: eventTypeId } = await openForBooking(test, { location: "Room 2", ...settings })
  const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
  await test.forget()
  const about = { bookingId: booking.id, eventId: events[0]!.id }
  return { test, eventTypeId, bookingId: booking.id, eventId: about.eventId, about, key: key ?? "" }
}

describe("rescheduleBooking", () => {
  it("moves a booking to an open slot, and keeps its id and key", async () => {
    const { test, about, key, bookingId } = await booked()
    const moved = await test.api.rescheduleBooking({ ...about, key, startTime: eleven, reason: "Train is late" }, guest)
    expect(moved).toMatchObject({
      booking: { id: bookingId, status: "confirmed" },
      events: [
        { id: about.eventId, startTime: eleven, endTime: at("2027-01-05T11:30"), sequence: 2, reason: "Train is late" }
      ],
      overlaps: []
    })
    expect(await test.sent()).toMatchObject([
      { type: "booking.updated", data: { changed: ["startTime", "endTime"], reason: "Train is late" } },
      {
        type: "booking.rescheduled",
        data: {
          reason: "Train is late",
          rescheduledBy: { type: "attendee", userId: null, name: "Vic Visitor" },
          events: [{ startTime: "2027-01-05T11:00:00.000Z", previousStartTime: "2027-01-05T10:00:00.000Z" }]
        }
      }
    ])
  })

  it("changes nothing when the same move is sent again", async () => {
    const { test, about, key } = await booked()
    await test.api.rescheduleBooking({ ...about, key, startTime: eleven }, guest)
    await test.forget()
    const again = await test.api.rescheduleBooking({ ...about, key, startTime: eleven }, guest)
    expect(again.events[0]?.sequence).toBe(2)
    expect(await test.sent()).toEqual([])
  })

  it("only goes to a free time, unless a host moves it over something", async () => {
    const { test, about, key, eventTypeId } = await booked()
    await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    const move = async (startTime: Date) => refusal(test.api.rescheduleBooking({ ...about, key, startTime }, guest))
    expect(await move(eleven)).toBe("TAKEN")
    expect(await move(evening)).toBe("TAKEN")
    expect(await move(at("2027-01-04T07:00"))).toBe("CLOSED")
    const over = { ...about, startTime: eleven, allowConflicts: true }
    expect(await refusal(test.api.rescheduleBooking({ ...over, key }, guest))).toBe("FORBIDDEN")
    expect(await test.api.rescheduleBooking(over, test.as("maya"))).toMatchObject({
      overlaps: [{ userId: "maya", startTime: eleven }],
      events: [{ startTime: eleven }]
    })
  })

  it("holds whoever booked to the notice, and hosts to none", async () => {
    const { test, about, key } = await booked({ minimumRescheduleNotice: 24 * 60 })
    await test.goTo(at("2027-01-04T10:01"))
    expect((await test.api.getBooking({ bookingId: about.bookingId, key }, guest)).events[0]?.canReschedule).toBe(false)
    expect(await refusal(test.api.rescheduleBooking({ ...about, key, startTime: eleven }, guest))).toBe("CLOSED")
    const byHost = await test.api.rescheduleBooking({ ...about, startTime: eleven }, test.as("maya"))
    expect(byHost.events[0]).toMatchObject({ startTime: eleven, canReschedule: true })
    expect((await test.sent("booking.rescheduled"))[0]?.data).toMatchObject({
      rescheduledBy: { type: "user", userId: "maya", name: "Maya Chen" }
    })
  })

  it("can be turned off for whoever booked", async () => {
    const { test, about, key } = await booked({ disableRescheduling: true, disableCancelling: true })
    expect(await refusal(test.api.rescheduleBooking({ ...about, key, startTime: eleven }, guest))).toBe("FORBIDDEN")
    expect(await refusal(test.api.cancelBooking({ bookingId: about.bookingId, key }, guest))).toBe("FORBIDDEN")
    // Nobody has to come at a time a host picked for them.
    await test.api.rescheduleBooking({ ...about, startTime: eleven }, test.as("maya"))
    const { booking } = await test.api.cancelBooking({ bookingId: about.bookingId, key }, guest)
    expect(booking.status).toBe("cancelled")
  })

  it("is over once it has started or been cancelled", async () => {
    const { test, about, key } = await booked()
    const other = await booked()
    await other.test.api.cancelBooking({ bookingId: other.bookingId, key: other.key }, guest)
    const move = { startTime: at("2027-01-06T11:00") }
    expect(await refusal(other.test.api.rescheduleBooking({ ...other.about, key: other.key, ...move }, guest))).toBe(
      "CONFLICT"
    )
    await test.goTo(at("2027-01-05T10:10"))
    expect(await refusal(test.api.rescheduleBooking({ ...about, key, ...move }, guest))).toBe("CLOSED")
    expect(await refusal(test.api.cancelBooking({ bookingId: about.bookingId, key }, guest))).toBe("CLOSED")
  })
})

describe("cancelBooking", () => {
  it("frees the time and tells everyone who was in it", async () => {
    const { test, bookingId, eventId, key, eventTypeId } = await booked()
    const { booking, events } = await test.api.cancelBooking({ bookingId, key, reason: "Ill" }, guest)
    expect(booking.status).toBe("cancelled")
    expect(events).toMatchObject([
      { status: "cancelled", reason: "Ill", endedBy: { type: "attendee", name: "Vic Visitor" }, canCancel: false }
    ])
    expect(await test.sent()).toMatchObject([
      {
        type: "booking.cancelled",
        data: {
          reason: "Ill",
          endedBy: { type: "attendee" },
          events: [{ id: eventId, status: "cancelled", previousStatus: "confirmed" }],
          people: [{ email: "vic@client.test" }]
        }
      }
    ])
    await test.forget()
    expect((await test.api.cancelBooking({ bookingId, key }, guest)).events[0]?.reason).toBe("Ill")
    expect(await test.sent()).toEqual([])
    expect((await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)).booking.status).toBe("confirmed")
  })

  it("holds whoever booked to the notice", async () => {
    const { test, bookingId, key } = await booked({ minimumCancellationNotice: 24 * 60 })
    await test.goTo(at("2027-01-04T10:01"))
    expect(await refusal(test.api.cancelBooking({ bookingId, key }, guest))).toBe("CLOSED")
    const { events } = await test.api.cancelBooking({ bookingId }, test.as("maya"))
    expect(events[0]?.endedBy).toMatchObject({ type: "user", userId: "maya" })
  })

  it("gives up one date, and says who can", async () => {
    const { test, about, key } = await booked()
    expect(await refusal(test.api.cancelBookingEvent(about, guest))).toBe("NOT_FOUND")
    expect(await refusal(test.api.cancelBookingEvent(about, test.as("theo")))).toBe("NOT_FOUND")
    const { events } = await test.api.cancelBookingEvent({ ...about, key, reason: " " }, guest)
    expect(events).toMatchObject([{ status: "cancelled", reason: null }])
    expect((await test.api.cancelBookingEvent({ ...about, key }, guest)).events).toEqual(events)
  })

  it("keeps who at the front desk cancelled it from whoever booked", async () => {
    const { test, bookingId, key } = await booked(
      {},
      setup({ canViewBooking: ({ actor }) => actor.roles.includes("admin") })
    )
    await test.api.cancelBooking({ bookingId }, test.as("ada"))
    const forVisitor = await test.api.getBooking({ bookingId, key }, guest)
    expect(forVisitor.events[0]?.endedBy).toEqual({ type: "user", userId: null, name: null, rule: null })
    const forHost = await test.api.getBooking({ bookingId }, test.as("maya"))
    expect(forHost.events[0]?.endedBy).toMatchObject({ userId: "ada", name: "Ada Admin" })
  })
})

describe("requestReschedule", () => {
  const proposed = { startTime: evening }

  it("keeps the old time after a maybe, until whoever booked takes the one that's proposed", async () => {
    const { test, about, key } = await booked({ disableRescheduling: true })
    const asked = await test.api.requestReschedule(
      { ...about, answer: "maybe", comment: "Dentist", proposedTime: proposed },
      test.as("maya")
    )
    const request = {
      answer: "maybe",
      comment: "Dentist",
      proposedTime: { startTime: evening, endTime: at("2027-01-05T19:30") }
    }
    expect(asked.events[0]).toMatchObject({ status: "confirmed", rescheduleRequest: request })
    expect(await test.sent()).toMatchObject([
      { type: "booking.rescheduleRequested", data: { answer: "maybe", comment: "Dentist" } }
    ])
    const seen = await test.api.getBooking({ bookingId: about.bookingId, key }, guest)
    expect(seen).toMatchObject({ viewer: { mustAnswer: true, canReschedule: true } })
    const moved = await test.api.rescheduleBooking({ ...about, key, startTime: evening }, guest)
    expect(moved).toMatchObject({
      events: [{ startTime: evening, rescheduleRequest: null }],
      viewer: { mustAnswer: false }
    })
  })

  it("can propose another length at the same start", async () => {
    const { test, about, key } = await booked()
    const longer = { startTime: ten, endTime: at("2027-01-05T11:30") }
    await test.api.requestReschedule({ ...about, answer: "maybe", proposedTime: longer }, test.as("maya"))
    const take = async () => test.api.rescheduleBooking({ ...about, key, startTime: ten }, guest)
    expect((await take()).events[0]).toMatchObject({ ...longer, rescheduleRequest: null })
    // Sent again, it changes nothing.
    expect((await take()).events[0]).toMatchObject(longer)
    expect(await test.sent("booking.rescheduled")).toHaveLength(1)
  })

  it("frees the old time after a no, and the booking comes back at the new one", async () => {
    const { test, about, key, eventTypeId } = await booked()
    const asked = await test.api.requestReschedule({ ...about, answer: "no" }, test.as("maya"))
    expect(asked).toMatchObject({
      booking: { status: "cancelled" },
      events: [{ status: "cancelled", rescheduleRequest: { answer: "no" }, canReschedule: true, canCancel: true }]
    })
    await test.api.book({ eventTypeId, startTime: ten, name: "Other", email: "other@client.test" }, guest)
    expect(await refusal(test.api.rescheduleBooking({ ...about, key, startTime: ten }, guest))).toBe("TAKEN")
    const moved = await test.api.rescheduleBooking({ ...about, key, startTime: eleven }, guest)
    expect(moved).toMatchObject({ booking: { status: "confirmed" }, events: [{ startTime: eleven, endedBy: null }] })
    expect((await test.sent("booking.updated"))[0]?.data).toMatchObject({ changed: ["status", "startTime", "endTime"] })
  })

  it("lets whoever booked keep the old time after a maybe, and not after a no", async () => {
    const { test, about, key } = await booked()
    await test.api.requestReschedule({ ...about, answer: "maybe" }, test.as("maya"))
    const kept = await test.api.answerBookingEvent({ ...about, key, answer: "yes", comment: "I'd keep it" }, guest)
    expect(kept.events[0]).toMatchObject({ answer: "yes", comment: "I'd keep it", rescheduleRequest: null })
    expect(await test.sent("attendee.answered")).toHaveLength(1)
    await test.api.requestReschedule({ ...about, answer: "no" }, test.as("maya"))
    expect(await refusal(test.api.answerBookingEvent({ ...about, key, answer: "yes" }, guest))).toBe("CONFLICT")
  })

  it("replaces the last request, and yes takes back a maybe but not a no", async () => {
    const { test, about } = await booked()
    const ask = async (answer: "yes" | "no" | "maybe", startTime?: Date) =>
      test.api.requestReschedule(
        { ...about, answer, ...(startTime ? { proposedTime: { startTime } } : {}) },
        test.as("maya")
      )
    await ask("maybe", eleven)
    expect((await ask("maybe", evening)).events[0]?.rescheduleRequest?.proposedTime?.startTime).toEqual(evening)
    expect((await ask("yes")).events[0]?.rescheduleRequest).toBeNull()
    await ask("no")
    expect(await refusal(ask("yes"))).toBe("CONFLICT")
    expect(await refusal(ask("maybe"))).toBe("CONFLICT")
    expect((await ask("no", eleven)).events[0]?.rescheduleRequest?.proposedTime?.startTime).toEqual(eleven)
    expect((await test.api.cancelBookingEvent(about, test.as("maya"))).events[0]).toMatchObject({
      status: "cancelled",
      rescheduleRequest: null,
      canReschedule: false
    })
  })

  it("only proposes a time that's free and still ahead, and only for hosts", async () => {
    const { test, about, key, eventTypeId } = await booked()
    await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    const propose = async (startTime: Date, endTime?: Date) =>
      refusal(
        test.api.requestReschedule(
          { ...about, answer: "maybe", proposedTime: { startTime, ...(endTime ? { endTime } : {}) } },
          test.as("maya")
        )
      )
    expect(await propose(eleven)).toBe("TAKEN")
    expect(await propose(at("2027-01-04T07:00"))).toBe("INVALID_INPUT")
    expect(await propose(evening, ten)).toBe("INVALID_INPUT")
    expect(await propose(ten)).toBe("INVALID_INPUT")
    expect(await refusal(test.api.requestReschedule({ ...about, answer: "maybe" }, test.as("theo")))).toBe("NOT_FOUND")
    expect(await refusal(test.api.requestReschedule({ ...about, key, answer: "no" } as never, guest))).toBe(
      "INVALID_INPUT"
    )
  })

  it("refuses the proposed time once someone else has it", async () => {
    const { test, about, key, eventTypeId } = await booked()
    await test.api.requestReschedule(
      { ...about, answer: "maybe", proposedTime: { startTime: eleven } },
      test.as("maya")
    )
    await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    expect(await refusal(test.api.rescheduleBooking({ ...about, key, startTime: eleven }, guest))).toBe("TAKEN")
  })
})

describe("updateBooking", () => {
  it("changes who's coming, and gives a new key when the address changes", async () => {
    const { test, bookingId, key } = await booked()
    const renamed = await test.api.updateBooking({ bookingId, key, name: "Victor" }, guest)
    expect(renamed.booking.name).toBe("Victor")
    expect(renamed).not.toHaveProperty("key")
    const moved = await test.api.updateBooking({ bookingId, key, email: "Victor@client.test" }, guest)
    expect(moved.booking.email).toBe("victor@client.test")
    expect(moved.key).toEqual(expect.any(String))
    expect(await refusal(test.api.getBooking({ bookingId, key }, guest))).toBe("NOT_FOUND")
    expect((await test.api.getBooking({ bookingId, key: moved.key ?? "" }, guest)).booking.name).toBe("Victor")
    expect((await test.sent("booking.updated")).map(({ data }) => (data as { changed: string[] }).changed)).toEqual([
      ["name"],
      ["email"]
    ])
  })

  it("checks the app's fields again, and says nothing when nothing changes", async () => {
    const test = setup({ additionalFields: z.object({ goal: z.string().min(3) }) })
    const { id: eventTypeId } = await openForBooking(test)
    const fields = { additionalFields: { goal: "Learn" } }
    const { booking, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor, ...fields }, guest)
    await test.forget()
    const about = { bookingId: booking.id, key: key ?? "" }
    await test.api.updateBooking({ ...about, ...fields }, guest)
    expect(await test.sent()).toEqual([])
    expect(await refusal(test.api.updateBooking({ ...about, additionalFields: { goal: "" } }, guest))).toBe(
      "INVALID_INPUT"
    )
    expect(
      (await test.api.updateBooking({ ...about, additionalFields: { goal: "Teach" } }, guest)).booking
    ).toMatchObject({
      additionalFields: { goal: "Teach" }
    })
  })
})

describe("whose booking it is", () => {
  it("opens for a verified address, and not for one nobody checked", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { booking } = await test.api.book(
      { eventTypeId, startTime: ten, name: "Sam", email: "sam@client.test" },
      guest
    )
    const about = { bookingId: booking.id }
    expect((await test.api.getBooking(about, test.as("sam"))).viewer).toMatchObject({
      role: "attendee",
      canCancel: true
    })
    expect(await refusal(test.api.getBooking(about, test.as("eve")))).toBe("NOT_FOUND")
    expect((await test.api.listBookings({}, test.as("sam"))).bookings).toHaveLength(1)
    const { events } = await test.api.cancelBooking(about, test.as("sam"))
    expect(events[0]?.endedBy).toMatchObject({ type: "attendee", userId: "sam" })
  })

  it("moves an anonymous person's bookings to the account they sign up with", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { booking } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, test.as("anon"))
    expect(await test.api.moveUser({ fromUserId: "anon", toUserId: "nina" })).toEqual({ done: true })
    expect(await refusal(test.api.getBooking({ bookingId: booking.id }, test.as("anon")))).toBe("NOT_FOUND")
    const seen = await test.api.getBooking({ bookingId: booking.id }, test.as("nina"))
    expect(seen).toMatchObject({ booking: { userId: "nina" }, viewer: { role: "attendee" } })
  })

  it("gives the keys of bookings to the app's server only", async () => {
    const { test, bookingId, key } = await booked()
    expect(await test.api.getBookingKeys({ bookingIds: [bookingId, "gone"] })).toEqual({ keys: { [bookingId]: key } })
    const http = await test.app.handler(
      new Request("https://app.test/api/apps/scheduling/getBookingKeys", { method: "POST", body: "{}" })
    )
    expect(http.status).toBe(404)
  })
})
