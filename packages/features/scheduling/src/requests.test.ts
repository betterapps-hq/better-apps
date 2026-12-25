import { BetterAppsError } from "better-apps"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  adminSeesAll,
  at,
  giveHours,
  guest,
  hostedBy,
  limitQueries,
  openForBooking,
  openTeam,
  refusal,
  setup,
  setupTeam,
  stopTheClock,
  visitor,
  type TestApp
} from "../test/app.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")
const noon = at("2027-01-05T12:00")

/** An app in which Vic has asked for a call with Maya on Tuesday at ten. */
async function asked(
  settings: Parameters<typeof openForBooking>[1] = {},
  test: TestApp = setup(adminSeesAll) as TestApp
) {
  const { id: eventTypeId } = await openForBooking(test, {
    location: "Room 2",
    requiresConfirmation: true,
    ...settings
  })
  const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
  await test.forget()
  const target = { bookingId: booking.id, eventId: events[0]!.id }
  const ref = { bookingId: booking.id, key: key ?? "" }
  const requestId = booking.requestId!
  const answer = async (status: "confirmed" | "declined", more: { requestId?: string; reason?: string } = {}) =>
    test.api.answerRequest({ bookingId: booking.id, requestId, status, ...more }, test.as("maya"))
  const open = async () => test.api.getBooking(ref, guest)
  /** When Maya's calls can start on Tuesday morning, as anyone sees it. */
  const morning = async () => {
    const { slots } = await test.api.getAvailability({ eventTypeId, from: ten, to: noon }, guest)
    return slots.map(({ startTime }) => startTime.toISOString().slice(11, 16))
  }
  return { test, eventTypeId, target, ref, requestId, answer, open, morning, booking, events }
}

describe("asking a host", () => {
  it("holds the time, and says it's waiting", async () => {
    const test = setup() as TestApp
    const { id: eventTypeId } = await openForBooking(test, { location: "Room 2", requiresConfirmation: true })
    await test.forget()
    const { booking, events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    expect(booking).toMatchObject({ status: "pending", requestId: expect.any(String) })
    // Where it is stays inside until a host has said yes.
    expect(events).toMatchObject([{ status: "pending", answerBy: ten, location: null, endedBy: null }])
    expect(events[0]?.hosts).toMatchObject([{ userId: "maya", email: null }])
    expect(await refusal(test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest))).toBe("TAKEN")
    expect(await test.sent()).toMatchObject([
      {
        type: "booking.requested",
        author: null,
        data: {
          booking: { id: booking.id, status: "pending", requestId: booking.requestId },
          events: [{ status: "pending", location: "Room 2", answerBy: "2027-01-05T10:00:00.000Z" }],
          people: [{ email: "vic@client.test", status: "pending", canCancel: true }]
        }
      }
    ])
    const { viewer } = await test.api.getBooking({ bookingId: booking.id }, test.as("maya"))
    expect(viewer).toMatchObject({ role: "host", canDecide: true })
    expect((await test.api.getEvent({ eventId: events[0]!.id }, test.as("maya"))).viewer.canDecide).toBe(true)
  })

  it("doesn't ask when a host books for someone, since they've agreed", async () => {
    const { test, eventTypeId } = await asked()
    const person = { name: "Sam Reyes" }
    const { booking, events } = await test.api.book({ eventTypeId, startTime: eleven, person }, test.as("maya"))
    expect(booking).toMatchObject({ status: "confirmed", requestId: null })
    expect(events[0]?.answerBy).toBe(null)
    expect(await test.sent()).toMatchObject([{ type: "booking.confirmed" }])
  })

  it("asks when a host books something of their own as anyone would", async () => {
    const { test, eventTypeId } = await asked()
    const { booking } = await test.api.book({ eventTypeId, startTime: eleven }, test.as("maya"))
    expect(booking.status).toBe("pending")
  })

  it("lists requests by their status", async () => {
    const { test, eventTypeId, answer, booking } = await asked()
    const later = await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    const gone = await test.api.book({ eventTypeId, startTime: noon, ...visitor }, guest)
    await test.api.cancelBooking({ bookingId: gone.booking.id }, test.as("maya"))
    const list = async (status?: "confirmed" | "pending" | "declined" | "cancelled" | ("pending" | "confirmed")[]) => {
      const { bookings } = await test.api.listBookings({ status }, test.as("maya"))
      return bookings.map((row) => row.booking.id)
    }
    expect(await list("pending")).toEqual([booking.id, later.booking.id])
    expect(await list("confirmed")).toEqual([])
    await answer("confirmed")
    await test.api.answerRequest(
      { bookingId: later.booking.id, requestId: later.booking.requestId!, status: "declined" },
      test.as("maya")
    )
    expect(await list("pending")).toEqual([])
    expect(await list("confirmed")).toEqual([booking.id])
    expect(await list(["pending", "confirmed"])).toEqual([booking.id])
    expect(await list("declined")).toEqual([later.booking.id])
    expect(await list("cancelled")).toEqual([gone.booking.id])
    expect(await list()).toEqual([booking.id, later.booking.id, gone.booking.id])
  })

  it("sends no reminder of something nobody has confirmed", async () => {
    const reminders = [
      { minutesBeforeEvent: 60, recipient: "attendees" },
      { minutesBeforeEvent: 30, recipient: "attendees" }
    ] as const
    const { test, answer } = await asked({ reminders })
    await test.goTo(at("2027-01-05T09:01"))
    expect(await test.sent("event.reminder")).toEqual([])
    await answer("confirmed")
    await test.goTo(at("2027-01-05T09:31"))
    expect(await test.sent("event.reminder")).toMatchObject([{ data: { reminder: { minutesBeforeEvent: 30 } } }])
  })
})

describe("answerRequest", () => {
  it("confirms it, and tells whoever asked", async () => {
    const { test, answer, open, morning } = await asked()
    const { booking, events, viewer } = await answer("confirmed")
    expect(booking).toMatchObject({ status: "confirmed", requestId: null })
    expect(events).toMatchObject([{ status: "confirmed", answerBy: null, location: "Room 2" }])
    expect(viewer.canDecide).toBe(false)
    expect((await open()).events[0]).toMatchObject({ location: "Room 2", hosts: [{ email: "maya@acme.test" }] })
    expect(await test.sent()).toMatchObject([
      {
        type: "booking.confirmed",
        author: { type: "user", userId: "maya" },
        data: {
          booking: { status: "confirmed", requestId: null },
          events: [{ status: "confirmed", previousStatus: "pending" }],
          people: [{ status: "confirmed" }]
        }
      }
    ])
    // Its time was held until the start, and now it's theirs.
    await test.goTo(at("2027-01-05T10:05"))
    expect((await open()).booking.status).toBe("confirmed")
    expect(await morning()).not.toContain("10:00")
  })

  it("declines it with a reason, and frees the time", async () => {
    const { test, answer, open, morning, ref } = await asked()
    expect(await morning()).not.toContain("10:00")
    const { booking, events } = await answer("declined", { reason: "Fully booked" })
    expect(booking).toMatchObject({ status: "declined", requestId: null })
    expect(events).toMatchObject([
      { status: "declined", reason: "Fully booked", endedBy: { type: "user", name: "Maya Chen" } }
    ])
    expect(await test.sent()).toMatchObject([
      {
        type: "booking.declined",
        data: {
          reason: "Fully booked",
          endedBy: { type: "user", userId: "maya" },
          events: [{ status: "declined", previousStatus: "pending" }],
          people: [{ email: "vic@client.test", canCancel: false, canReschedule: false }]
        }
      }
    ])
    expect(await morning()).toContain("10:00")
    expect((await open()).events[0]).toMatchObject({ status: "declined", description: null, canReschedule: false })
    const eventId = events[0]!.id
    expect(await refusal(test.api.rescheduleBooking({ ...ref, eventId, startTime: eleven }, guest))).toBe("CONFLICT")
    expect(await refusal(test.api.answerBookingEvent({ ...ref, eventId, answer: "yes" }, guest))).toBe("CONFLICT")
    // There's nothing left to give up.
    await test.forget()
    expect((await test.api.cancelBooking(ref, guest)).booking.status).toBe("declined")
    expect(await test.sent()).toEqual([])
  })

  it("takes the same answer twice, and no other one after it", async () => {
    const { test, answer } = await asked()
    await answer("confirmed")
    await test.forget()
    expect((await answer("confirmed")).booking.status).toBe("confirmed")
    expect(await refusal(answer("declined"))).toBe("CONFLICT")
    const other = await asked()
    await other.answer("declined")
    await other.test.forget()
    expect((await other.answer("declined")).booking.status).toBe("declined")
    expect(await refusal(other.answer("confirmed"))).toBe("CONFLICT")
    expect([...(await test.sent()), ...(await other.test.sent())]).toEqual([])
  })

  it("is only for hosts and managers", async () => {
    const { test, booking, ref, requestId } = await asked()
    const say = { bookingId: booking.id, requestId, status: "confirmed" } as const
    expect(await refusal(test.api.answerRequest(say, guest))).toBe("NOT_FOUND")
    expect(await refusal(test.api.answerRequest(say, test.as("theo")))).toBe("NOT_FOUND")
    expect((await test.api.getBooking(ref, guest)).viewer).toMatchObject({ canDecide: false, canCancel: true })
    expect((await test.api.answerRequest(say, test.as("ada"))).booking.status).toBe("confirmed")
    // Whoever booked can see it, and can't say yes for the host.
    const own = await test.api.book(
      { eventTypeId: (await openForBooking(test, { requiresConfirmation: true })).id, startTime: eleven },
      test.as("sam")
    )
    const sams = { bookingId: own.booking.id, requestId: own.booking.requestId!, status: "confirmed" } as const
    expect(await refusal(test.api.answerRequest(sams, test.as("sam")))).toBe("FORBIDDEN")
  })

  it("only has a reason with a no", async () => {
    const { answer } = await asked()
    expect(await refusal(answer("confirmed", { reason: "See you" }))).toBe("INVALID_INPUT")
  })

  it("lets the app's server answer, such as after an approval, and the app refuse everyone else", async () => {
    const test = setup({
      hooks: {
        before: {
          answerRequest: ({ input, actor, booking }) => {
            if (actor) {
              throw new BetterAppsError("FORBIDDEN", `Only an approval can answer ${booking.status} requests.`)
            }
            return input
          }
        }
      }
    }) as TestApp
    const { answer, booking, requestId } = await asked({}, test)
    await expect(answer("confirmed")).rejects.toThrow("Only an approval can answer pending requests.")
    const confirmed = await test.api.answerRequest({ bookingId: booking.id, requestId, status: "confirmed" })
    expect(confirmed.booking.status).toBe("confirmed")
    expect((await test.sent("booking.confirmed"))[0]?.author).toBe(null)
  })
})

describe("a request nobody answers", () => {
  it("is declined at the start, by nobody", async () => {
    const { test, answer, open } = await asked()
    await test.goTo(ten)
    expect((await open()).events).toMatchObject([
      { status: "declined", reason: null, endedBy: { type: "system", rule: "noAnswer" } }
    ])
    expect(await test.sent()).toMatchObject([
      {
        type: "booking.declined",
        author: null,
        actor: null,
        data: {
          endedBy: { type: "system", rule: "noAnswer" },
          events: [{ previousStatus: "pending" }],
          people: [{ email: "vic@client.test" }]
        }
      }
    ])
    expect(await refusal(answer("confirmed"))).toBe("CLOSED")
    expect(await refusal(answer("declined"))).toBe("CLOSED")
  })

  it("is over when its time is up, before any timer has run", async () => {
    const { test, answer, open, morning, ref, target, eventTypeId, booking } = await asked({ confirmWithin: 60 })
    expect((await open()).events[0]?.answerBy).toEqual(at("2027-01-04T09:00"))
    expect(await morning()).not.toContain("10:00")
    // Nothing delivers messages here, so only the clock says it's over.
    vi.setSystemTime(at("2027-01-04T09:00"))
    expect(await morning()).toContain("10:00")
    expect((await open()).booking).toMatchObject({ status: "declined", requestId: null })
    expect((await test.api.getBooking(ref, guest)).viewer).toMatchObject({ canCancel: false, canReschedule: false })
    const asHost = test.as("maya")
    expect((await test.api.getEvent({ eventId: target.eventId }, asHost)).event.status).toBe("cancelled")
    const list = async (status: "pending" | "declined") =>
      (await test.api.listBookings({ status }, asHost)).bookings.map((row) => row.booking.id)
    expect(await list("pending")).toEqual([])
    const { events } = await test.api.listEvents({ from: ten, to: noon }, asHost)
    expect(events).toEqual([])
    const free = await test.api.getAvailability({ userIds: ["maya"], from: ten, to: eleven }, asHost)
    expect(free.slots).toHaveLength(1)
    expect(await refusal(answer("confirmed"))).toBe("CLOSED")
    expect(await refusal(test.api.rescheduleBooking({ ...ref, ...target, startTime: noon }, guest))).toBe("CONFLICT")
    expect(await test.sent()).toMatchObject([{ type: "booking.declined", data: { booking: { id: booking.id } } }])
    expect(await list("declined")).toEqual([booking.id])
    expect(await morning()).toContain("10:00")
    expect((await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)).booking.status).toBe("pending")
  })

  it("is listed as declined, also before its timer has run", async () => {
    const { test, booking, eventTypeId } = await asked({ confirmWithin: 60 })
    const later = await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    const listed = async (...status: ("confirmed" | "pending" | "declined" | "cancelled")[]) => {
      const { bookings } = await test.api.listBookings({ status }, test.as("maya"))
      return bookings.map((one) => [one.booking.id, one.booking.status])
    }
    const [first, second] = [booking.id, later.booking.id]
    expect(await listed("declined")).toEqual([])
    await test.api.answerRequest(
      { bookingId: second, requestId: later.booking.requestId!, status: "confirmed" },
      test.as("maya")
    )
    vi.setSystemTime(at("2027-01-04T09:00"))
    const check = async () => {
      expect(await listed("declined")).toEqual([[first, "declined"]])
      expect(await listed("declined", "cancelled")).toEqual([[first, "declined"]])
      expect(await listed("confirmed", "declined")).toEqual([
        [first, "declined"],
        [second, "confirmed"]
      ])
      expect(await listed("pending", "cancelled")).toEqual([])
    }
    await check()
    await test.app.deliverEvents()
    await check()
  })

  it("ends in the same change when someone takes its time before the timer has run", async () => {
    const { test, open, eventTypeId, booking } = await asked({ confirmWithin: 60 })
    vi.setSystemTime(at("2027-01-04T09:30"))
    const second = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    expect(second.booking.status).toBe("pending")
    expect((await open()).booking.status).toBe("declined")
    // Whoever asked first hears about it from their own timer.
    expect(
      (await test.sent()).map(({ type, data }) => [type, (data as { booking: { id: string } }).booking.id])
    ).toEqual([
      ["booking.requested", second.booking.id],
      ["booking.declined", booking.id]
    ])
    expect((await test.sent("booking.declined"))[0]).toMatchObject({
      author: null,
      data: { endedBy: { type: "system", rule: "noAnswer" }, events: [{ previousStatus: "pending" }] }
    })
  })

  it("makes room for a call that moves there, too", async () => {
    const { test, open, eventTypeId } = await asked({ confirmWithin: 60 })
    const other = await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    vi.setSystemTime(at("2027-01-04T08:59"))
    await test.api.answerRequest(
      { bookingId: other.booking.id, requestId: other.booking.requestId!, status: "confirmed" },
      test.as("maya")
    )
    const move = { bookingId: other.booking.id, eventId: other.events[0]!.id, key: other.key!, startTime: ten }
    expect(await refusal(test.api.rescheduleBooking(move, guest))).toBe("TAKEN")
    vi.setSystemTime(at("2027-01-04T09:00"))
    expect((await test.api.rescheduleBooking(move, guest)).events).toMatchObject([
      { startTime: ten, status: "pending", answerBy: at("2027-01-04T10:00") }
    ])
    expect((await open()).booking.status).toBe("declined")
    expect(await test.sent("booking.declined")).toHaveLength(1)
  })

  it("never waits past the start, however long a host may take", async () => {
    const { events } = await asked({ confirmWithin: 7 * 24 * 60 })
    expect(events[0]?.answerBy).toEqual(ten)
  })

  it("gives the host their turn back", async () => {
    const test = await setupTeam()
    const eventTypeId = await openTeam(test, hostedBy("ann", "ben"), {
      availabilityMethod: "maxAvailability",
      requiresConfirmation: true,
      confirmWithin: 60
    })
    const book = async (startTime: Date) => {
      const { events } = await test.api.book({ eventTypeId, startTime, ...visitor }, guest)
      return events[0]?.hosts[0]?.userId
    }
    expect(await book(ten)).toBe("ann")
    await test.goTo(at("2027-01-04T09:00"))
    // Ann's request came to nothing, so it's her turn again.
    expect(await book(eleven)).toBe("ann")
    expect(await book(eleven)).toBe("ben")
  })
})

describe("moving a request", () => {
  it("asks again when whoever booked moves it, and gives up the old time", async () => {
    const { test, answer, ref, target, requestId, morning } = await asked({ confirmWithin: 120 })
    await answer("confirmed")
    await test.forget()
    vi.setSystemTime(at("2027-01-04T12:00"))
    const { booking, events } = await test.api.rescheduleBooking({ ...ref, ...target, startTime: eleven }, guest)
    expect(booking.status).toBe("pending")
    expect(booking.requestId).not.toBe(requestId)
    expect(events).toMatchObject([
      { startTime: eleven, status: "pending", answerBy: at("2027-01-04T14:00"), location: null }
    ])
    expect(await morning()).toContain("10:00")
    expect(await morning()).not.toContain("11:00")
    expect(await test.sent()).toMatchObject([
      { type: "booking.updated", data: { changed: ["status", "startTime", "endTime"] } },
      {
        type: "booking.rescheduled",
        data: { events: [{ status: "pending", previousStartTime: "2027-01-05T10:00:00.000Z" }] }
      },
      { type: "booking.requested", data: { booking: { requestId: booking.requestId } } }
    ])
    // A yes from a page that still has the old time is refused.
    expect(await refusal(answer("confirmed"))).toBe("CONFLICT")
    expect((await answer("confirmed", { requestId: booking.requestId! })).booking.status).toBe("confirmed")
  })

  it("gives a request that moves the whole time to answer again", async () => {
    const { test, ref, target, open } = await asked({ confirmWithin: 60 })
    await test.goTo(at("2027-01-04T08:50"))
    await test.api.rescheduleBooking({ ...ref, ...target, startTime: eleven }, guest)
    await test.goTo(at("2027-01-04T09:10"))
    expect((await open()).events).toMatchObject([{ status: "pending", answerBy: at("2027-01-04T09:50") }])
    await test.goTo(at("2027-01-04T09:50"))
    expect((await open()).booking.status).toBe("declined")
    expect(await test.sent("booking.declined")).toHaveLength(1)
  })

  it("is confirmed by a host who picks another time for it", async () => {
    const { test, target, open } = await asked()
    const { booking, events } = await test.api.rescheduleBooking({ ...target, startTime: eleven }, test.as("maya"))
    expect(booking).toMatchObject({ status: "confirmed", requestId: null })
    expect(events[0]?.answerBy).toBe(null)
    expect(await test.sent()).toMatchObject([
      { type: "booking.updated", data: { changed: ["status", "startTime", "endTime"] } },
      { type: "booking.rescheduled", data: { events: [{ status: "confirmed" }] } },
      { type: "booking.confirmed", data: { events: [{ previousStatus: "pending" }] } }
    ])
    await test.goTo(at("2027-01-05T10:59"))
    expect((await open()).booking.status).toBe("confirmed")
  })

  it("is confirmed by a host who moves its event, and still waits after any other change to it", async () => {
    const { test, target, open } = await asked()
    const { eventId } = target
    await test.api.updateEvent({ eventId, title: "First lesson" }, test.as("maya"))
    expect((await open()).booking.status).toBe("pending")
    await test.forget()
    await test.api.updateEvent({ eventId, startTime: eleven }, test.as("maya"))
    expect((await open()).events).toMatchObject([{ status: "confirmed", startTime: eleven, answerBy: null }])
    expect((await test.sent()).map(({ type }) => type)).toEqual([
      "event.updated",
      "event.rescheduled",
      "booking.confirmed"
    ])
  })

  it("holds the time of a host who's swapped in until the answer", async () => {
    const test = setup(adminSeesAll) as TestApp
    const { target, open } = await asked({ confirmWithin: 60 }, test)
    await openForBooking(test, {}, { hostId: "theo" })
    await test.api.updateEvent({ eventId: target.eventId, hosts: [{ userId: "theo" }] }, test.as("ada"))
    const when = async () => {
      const { slots } = await test.api.getAvailability({ userIds: ["theo"], from: ten, to: eleven }, test.as("theo"))
      return slots.map(({ startTime }) => startTime)
    }
    expect((await open()).events).toMatchObject([{ status: "pending", hosts: [{ userId: "theo" }] }])
    expect(await when()).toEqual([at("2027-01-05T10:30")])
    vi.setSystemTime(at("2027-01-04T09:00"))
    expect(await when()).toEqual([ten])
  })
})

describe("a host who needs another time for a request", () => {
  it("leaves it waiting after a maybe, and confirms the time they proposed once it's taken", async () => {
    const { test, ref, target, answer, open } = await asked()
    const asHost = test.as("maya")
    const proposedTime = { startTime: noon }
    await test.api.requestReschedule({ ...target, answer: "maybe", proposedTime }, asHost)
    expect((await open()).events).toMatchObject([{ status: "pending", rescheduleRequest: { answer: "maybe" } }])
    await test.forget()
    const { booking } = await test.api.rescheduleBooking({ ...ref, ...target, startTime: noon }, guest)
    expect(booking).toMatchObject({ status: "confirmed", requestId: null })
    expect((await test.sent()).map(({ type }) => type)).toEqual([
      "booking.updated",
      "booking.rescheduled",
      "booking.confirmed"
    ])
    expect(await refusal(answer("declined"))).toBe("CONFLICT")
  })

  it("asks again when they pick another slot than the one proposed", async () => {
    const { test, ref, target } = await asked()
    await test.api.requestReschedule({ ...target, answer: "maybe", proposedTime: { startTime: noon } }, test.as("maya"))
    const { booking } = await test.api.rescheduleBooking({ ...ref, ...target, startTime: eleven }, guest)
    expect(booking.status).toBe("pending")
  })

  it("declines it with a no, and still lets them pick another time", async () => {
    const { test, ref, target, open, morning, answer } = await asked()
    await test.api.requestReschedule({ ...target, answer: "no", comment: "At the dentist" }, test.as("maya"))
    expect((await open()).booking).toMatchObject({ status: "declined", requestId: null })
    expect(await open()).toMatchObject({
      events: [{ canReschedule: true, canCancel: true, rescheduleRequest: { comment: "At the dentist" } }],
      viewer: { mustAnswer: true }
    })
    expect(await morning()).toContain("10:00")
    expect(await test.sent()).toMatchObject([
      { type: "booking.rescheduleRequested", data: { answer: "no", booking: { status: "declined" } } }
    ])
    expect(await refusal(answer("confirmed"))).toBe("CONFLICT")
    // Its timer has nothing left to end.
    await test.forget()
    const { booking } = await test.api.rescheduleBooking({ ...ref, ...target, startTime: eleven }, guest)
    expect(booking.status).toBe("pending")
    expect(await test.sent()).toMatchObject([
      { type: "booking.updated", data: { changed: ["status", "startTime", "endTime"] } },
      { type: "booking.rescheduled" },
      { type: "booking.requested" }
    ])
    await test.goTo(at("2027-01-05T10:30"))
    expect((await open()).booking.status).toBe("pending")
  })

  it("can be given up after a no", async () => {
    const { test, ref, target } = await asked()
    await test.api.requestReschedule({ ...target, answer: "no" }, test.as("maya"))
    await test.forget()
    const { booking } = await test.api.cancelBooking(ref, guest)
    expect(booking.status).toBe("cancelled")
    expect(await test.sent()).toMatchObject([
      { type: "booking.cancelled", data: { events: [{ previousStatus: "declined" }] } }
    ])
  })
})

describe("with a team", () => {
  it("fits in one request on Cloudflare D1's free plan when ten hosts are asked together", async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `host${index}`)
    const people = ids.map((id) => ({
      id,
      name: id,
      email: `${id}@acme.test`,
      emailVerified: true,
      orgId: "acme",
      roles: ["teacher"]
    }))
    const test = setup(adminSeesAll, { people })
    await giveHours(test, ids)
    const together = { availabilityMethod: "collective", requiresConfirmation: true, confirmWithin: 60 } as const
    const [one, long] = [
      await openTeam(test, hostedBy(...ids), together),
      await openTeam(test, hostedBy(...ids), { ...together, durationMinutes: 120 })
    ]
    const counted = limitQueries(test.database)
    const taken: number[] = []
    const count = async <Result>(call: () => Promise<Result>) => {
      await test.forget()
      const { result, queries } = await counted(call)
      taken.push(queries)
      return result
    }
    const ask = async (eventTypeId: string, startTime: Date) =>
      count(async () => test.api.book({ eventTypeId, startTime, ...visitor }, guest))
    const answer = async ({ booking }: Awaited<ReturnType<typeof ask>>, status: "confirmed" | "declined") =>
      count(async () =>
        test.api.answerRequest({ bookingId: booking.id, requestId: booking.requestId!, status }, test.as("host3"))
      )
    const first = await ask(one, ten)
    await answer(first, "confirmed")
    await answer(await ask(one, eleven), "declined")
    const ranOut = await ask(one, eleven)
    const move = { bookingId: first.booking.id, eventId: first.events[0]!.id, key: first.key! }
    await count(async () => test.api.rescheduleBooking({ ...move, startTime: noon }, guest))
    await test.forget()
    // Both have run out, and they're both in the way of a longer one with all ten hosts.
    vi.setSystemTime(at("2027-01-04T09:30"))
    const last = await counted(async () => test.api.book({ eventTypeId: long, startTime: eleven, ...visitor }, guest))
    taken.push(last.queries)
    for (const { booking } of [first, ranOut]) {
      expect((await test.api.getBooking({ bookingId: booking.id })).booking.status).toBe("declined")
    }
    expect(Math.max(...taken)).toBeLessThan(50)
    expect(test.errors).toEqual([])
  })
})

describe("calling off a request", () => {
  it("lets whoever asked take it back", async () => {
    const { test, ref, answer, morning } = await asked()
    expect((await test.api.cancelBooking(ref, guest)).booking).toMatchObject({ status: "cancelled", requestId: null })
    expect(await test.sent()).toMatchObject([
      { type: "booking.cancelled", data: { events: [{ previousStatus: "pending" }] } }
    ])
    expect(await morning()).toContain("10:00")
    expect(await refusal(answer("confirmed"))).toBe("CONFLICT")
  })

  it("can't come back once a host has cancelled its event, since nobody had a place", async () => {
    const { test, target, open } = await asked()
    const { eventId } = target
    await test.api.cancelEvent({ eventId, reason: "Snow" }, test.as("maya"))
    expect((await open()).events).toMatchObject([{ status: "cancelled", reason: "Snow" }])
    expect(await test.sent()).toMatchObject([
      { type: "event.cancelled", data: { people: [{ email: "vic@client.test", previousStatus: "pending" }] } }
    ])
    expect(await refusal(test.api.updateEvent({ eventId, status: "scheduled" }, test.as("maya")))).toBe("CONFLICT")
  })

  it("can't bring back one that was declined, unless its host asked for another time", async () => {
    const { test, target, answer } = await asked()
    const back = { eventId: target.eventId, status: "scheduled", startTime: eleven } as const
    await answer("declined")
    expect(await refusal(test.api.updateEvent(back, test.as("maya")))).toBe("CONFLICT")
    const other = await asked()
    const again = { ...back, eventId: other.target.eventId }
    await other.test.api.requestReschedule({ ...other.target, answer: "no" }, other.test.as("maya"))
    await other.test.api.updateEvent(again, other.test.as("maya"))
    expect((await other.open()).events).toMatchObject([{ status: "confirmed", startTime: eleven }])
  })

  it("goes with whoever is removed, also one that ran out or waits for another time", async () => {
    const { test, eventTypeId, target } = await asked({ confirmWithin: 60 })
    const late = await test.api.book({ eventTypeId, startTime: eleven, ...visitor }, guest)
    await test.api.requestReschedule(
      { bookingId: late.booking.id, eventId: late.events[0]!.id, answer: "no" },
      test.as("maya")
    )
    vi.setSystemTime(at("2027-01-04T09:30"))
    const still = await test.api.book({ eventTypeId, startTime: noon, ...visitor }, guest)
    let rounds = 0
    while (!(await test.api.removePerson({ id: visitor.email })).done) {
      rounds += 1
      expect(rounds).toBeLessThan(10)
    }
    const { bookings } = await test.api.listBookings({}, test.as("maya"))
    expect(bookings.map(({ booking }) => [booking.id, booking.status, booking.email])).toEqual([
      [target.bookingId, "cancelled", null],
      [late.booking.id, "cancelled", null],
      [still.booking.id, "cancelled", null]
    ])
    await test.goTo(at("2027-01-05T13:00"))
    expect(test.errors).toEqual([])
  })
})
