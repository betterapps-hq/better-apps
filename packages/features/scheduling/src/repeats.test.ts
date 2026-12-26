// Sending a call again after the connection dropped. Every `PUT` and `PATCH` gives the answer it gave before, changes
// nothing and tells nobody twice.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  adminSeesAll,
  at,
  guest,
  openForBooking,
  refusal,
  setup,
  stopTheClock,
  visitor,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { schedulingHttp } from "./http.js"
import { attendeeModel, type AttendeeRow } from "./schema.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")
const two = at("2027-01-05T14:00")
const typed = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })

type Api = TestApp["api"]
type NewEvent = Parameters<Api["createEvent"]>[0]
type Said = Pick<Parameters<Api["answerInvitation"]>[0], "answer" | "comment" | "proposedTime" | "timeZone">
type Send = () => Promise<unknown>
type Scene = (test: TestApp) => Promise<Send>

const weekly = { recurrence: "FREQ=WEEKLY;COUNT=3" }
const whole = { ...weekly, bookedAsWhole: true }
const held = { waitlist: { mustConfirm: true, confirmWithin: 60 } }

/** A group event or a series that Maya made, for one person. */
async function open({ api, as }: TestApp, settings: Partial<NewEvent> = {}) {
  const { event, seriesId } = await api.createEvent(
    { title: "Epee", startTime: ten, durationMinutes: 60, capacity: 1, isPublic: true, ...settings },
    as("maya")
  )
  return { eventId: event.id, seriesId }
}

/** Someone who signs up, and what they need to change that. */
async function join(
  { api }: TestApp,
  { eventId, seriesId }: { eventId: string; seriesId: string | null },
  name: string
) {
  const where = seriesId === null ? { eventId } : { seriesId }
  const { booking, events, key } = await api.book({ ...where, ...typed(name), waitlist: true }, guest)
  return { ref: { bookingId: booking.id, key: key! }, eventId: events[0]!.id }
}

/** Someone who waited, and has a place held for them now. */
async function offered(test: TestApp, settings: Partial<NewEvent> = {}) {
  const opened = await open(test, { ...held, ...settings })
  const ann = await join(test, opened, "Ann")
  const bo = await join(test, opened, "Bo")
  await test.api.cancelBooking(ann.ref, guest)
  await test.app.deliverEvents()
  expect((await test.api.getBooking(bo.ref, guest)).events[0]!.status).toBe("offered")
  return bo
}

/** Someone who was asked to come. */
async function invited(test: TestApp, settings: Partial<NewEvent> = {}) {
  const { eventId, seriesId } = await open(test, settings)
  const people = [typed("Ivy")]
  const { bookings } =
    seriesId === null
      ? await test.api.invite({ eventId, people }, test.as("maya"))
      : await test.api.inviteToSeries({ seriesId, people }, test.as("maya"))
  const bookingId = bookings[0]!.id
  const { keys } = await test.api.getBookingKeys({ bookingIds: [bookingId] })
  return { ref: { bookingId, key: keys[bookingId]! }, eventId }
}

/** Someone who was asked to come once it was full, waited, and has a place held for them now. */
async function invitedAndOffered(test: TestApp) {
  const opened = await open(test, held)
  const ann = await join(test, opened, "Ann")
  const { bookings } = await test.api.invite({ eventId: opened.eventId, people: [{ userId: "theo" }] }, test.as("maya"))
  await test.api.book({ eventId: opened.eventId, waitlist: true }, test.as("theo"))
  await test.api.cancelBooking(ann.ref, guest)
  await test.app.deliverEvents()
  const bookingId = bookings[0]!.id
  const { keys } = await test.api.getBookingKeys({ bookingIds: [bookingId] })
  const { booking, events } = await test.api.getBooking({ bookingId }, test.as("theo"))
  expect([booking.isInvited, events[0]!.status]).toEqual([true, "offered"])
  return { ref: { bookingId, key: keys[bookingId]! }, eventId: opened.eventId }
}

/** A call that someone booked with Maya. */
async function booked({ api, as }: TestApp, settings: Parameters<typeof openForBooking>[1] = {}, more: object = {}) {
  const { id: eventTypeId } = await openForBooking({ api, as }, settings)
  const { booking, events, key } = await api.book({ eventTypeId, startTime: ten, ...visitor, ...more }, guest)
  return { ref: { bookingId: booking.id, key: key! }, eventId: events[0]!.id, requestId: booking.requestId! }
}

const answersTo =
  (arrange: (test: TestApp) => Promise<{ ref: { bookingId: string; key: string }; eventId: string }>, said: Said) =>
  (isAboutDate: boolean): Scene =>
  async (test) => {
    const { ref, eventId } = await arrange(test)
    return isAboutDate
      ? async () => test.api.answerBookingEvent({ ...ref, eventId, ...said }, guest)
      : async () => test.api.answerInvitation({ ...ref, ...said }, guest)
  }

const proposed = { startTime: eleven }
const saidAlike: Record<string, ReturnType<typeof answersTo>> = {
  "a yes to a held place": answersTo(offered, { answer: "yes" }),
  "a yes to a held place, with a comment": answersTo(offered, { answer: "yes", comment: "On my way" }),
  "a yes to a held place, from another time zone": answersTo(offered, { answer: "yes", timeZone: "Asia/Tokyo" }),
  "a yes to a held place that a host has to agree to": answersTo(
    async (test) => offered(test, { requiresConfirmation: true }),
    { answer: "yes" }
  ),
  "a no to a held place": answersTo(offered, { answer: "no" }),
  "a no to a held place, with a comment": answersTo(offered, { answer: "no", comment: "Too late" }),
  "a yes to a held place on every date": answersTo(async (test) => offered(test, weekly), { answer: "yes" }),
  "a no to a held place on every date": answersTo(async (test) => offered(test, weekly), { answer: "no" }),
  "a yes to a held place, from someone who was invited": answersTo(invitedAndOffered, { answer: "yes" }),
  "a no to a held place, from someone who was invited": answersTo(invitedAndOffered, { answer: "no" }),
  "a yes to an invitation": answersTo(invited, { answer: "yes", comment: "Gladly" }),
  "a no to an invitation": answersTo(invited, { answer: "no", comment: "I'm away" }),
  "a maybe to an invitation": answersTo(invited, { answer: "maybe" }),
  "a no with another time": answersTo(invited, { answer: "no", proposedTime: proposed }),
  "a yes to an invitation to every date": answersTo(async (test) => invited(test, weekly), { answer: "yes" }),
  "a no to an invitation to every date": answersTo(async (test) => invited(test, weekly), { answer: "no" })
}
const saidAboutWhole: typeof saidAlike = {
  "a yes to a held place in a series as a whole": answersTo(async (test) => offered(test, whole), { answer: "yes" }),
  "a no to a held place in a series as a whole": answersTo(async (test) => offered(test, whole), {
    answer: "no",
    comment: "Too late"
  }),
  "a yes to an invitation to a series as a whole": answersTo(async (test) => invited(test, whole), { answer: "yes" }),
  "a no to an invitation to a series as a whole": answersTo(async (test) => invited(test, whole), { answer: "no" })
}

const each = (all: typeof saidAlike, isAboutDate: boolean): Record<string, Scene> =>
  Object.fromEntries(Object.entries(all).map(([name, scene]) => [name, scene(isAboutDate)]))

/** Every call that can be sent again. What a `DELETE` deleted is gone, so a second one is `NOT_FOUND`. */
type Repeatable = {
  [Name in keyof typeof schedulingHttp]: (typeof schedulingHttp)[Name]["method"] extends "PUT" | "PATCH" ? Name : never
}[keyof typeof schedulingHttp]

/** What's sent twice, for every call that promises it. A new one doesn't compile until it has a scene. */
const scenes: Record<Repeatable, Record<string, Scene>> = {
  updateEventType: {
    "a new name": async (test) => {
      const { id: eventTypeId } = await openForBooking(test)
      return async () => test.api.updateEventType({ eventTypeId, title: "Long call" }, test.as("maya"))
    }
  },
  updateSchedule: {
    "other hours": async (test) => {
      await openForBooking(test)
      const { schedules } = await test.api.listSchedules({}, test.as("maya"))
      const change = { scheduleId: schedules[0]!.id, hours: { MO: [["10:00", "12:00"]] } } as Parameters<
        Api["updateSchedule"]
      >[0]
      return async () => test.api.updateSchedule(change, test.as("maya"))
    }
  },
  updateEvent: {
    "another time, with a reason": async (test) => {
      const opened = await open(test)
      await join(test, opened, "Ann")
      const change = { eventId: opened.eventId, startTime: two, reason: "The hall is taken" }
      return async () => test.api.updateEvent(change, test.as("maya"))
    }
  },
  cancelEvent: {
    "an event with people in it": async (test) => {
      const opened = await open(test)
      await join(test, opened, "Ann")
      return async () => test.api.cancelEvent({ eventId: opened.eventId, reason: "Snow" }, test.as("maya"))
    }
  },
  markAttendance: {
    "someone who came": async (test) => {
      const opened = await open(test)
      const { ref } = await join(test, opened, "Ann")
      vi.setSystemTime(eleven)
      const attendees = [{ bookingId: ref.bookingId, attended: true }]
      return async () => test.api.markAttendance({ eventId: opened.eventId, attendees }, test.as("maya"))
    }
  },
  updateSeries: {
    "another time": async (test) => {
      const { seriesId } = await open(test, weekly)
      return async () => test.api.updateSeries({ seriesId: seriesId!, startTime: "2027-01-05T14:00" }, test.as("maya"))
    }
  },
  cancelSeries: {
    "a series with people in it": async (test) => {
      const opened = await open(test, weekly)
      await join(test, opened, "Ann")
      return async () => test.api.cancelSeries({ seriesId: opened.seriesId!, reason: "Snow" }, test.as("maya"))
    }
  },
  updateBooking: {
    "another name": async (test) => {
      const { ref } = await booked(test)
      return async () => test.api.updateBooking({ ...ref, name: "Victor" }, guest)
    }
  },
  cancelBooking: {
    "a call": async (test) => {
      const { ref } = await booked(test)
      return async () => test.api.cancelBooking({ ...ref, reason: "Ill" }, guest)
    },
    "a series as a whole": async (test) => {
      const { ref } = await join(test, await open(test, whole), "Ann")
      return async () => test.api.cancelBooking(ref, guest)
    }
  },
  cancelBookingEvent: {
    "one date": async (test) => {
      const { ref, eventId } = await join(test, await open(test, weekly), "Ann")
      return async () => test.api.cancelBookingEvent({ ...ref, eventId }, guest)
    }
  },
  rescheduleBooking: {
    "another time": async (test) => {
      const { ref, eventId } = await booked(test)
      return async () => test.api.rescheduleBooking({ ...ref, eventId, startTime: two }, guest)
    }
  },
  requestReschedule: {
    "a host who can't come": async (test) => {
      const { ref, eventId } = await booked(test)
      const asked = { bookingId: ref.bookingId, eventId, answer: "no", comment: "I'm ill" } as const
      return async () => test.api.requestReschedule(asked, test.as("maya"))
    },
    "a host who'd like another time": async (test) => {
      const { ref, eventId } = await booked(test)
      const proposedTime = { startTime: two }
      const asked = { bookingId: ref.bookingId, eventId, answer: "maybe", proposedTime } as const
      return async () => test.api.requestReschedule(asked, test.as("maya"))
    }
  },
  answerBookingEvent: {
    ...each(saidAlike, true),
    "a yes to a host who asks for another time": async (test) => {
      const { ref, eventId } = await booked(test)
      await test.api.requestReschedule({ bookingId: ref.bookingId, eventId, answer: "maybe" }, test.as("maya"))
      return async () => test.api.answerBookingEvent({ ...ref, eventId, answer: "yes" }, guest)
    },
    "a no to one date of a series as a whole": async (test) => {
      const { ref, eventId } = await join(test, await open(test, whole), "Ann")
      return async () => test.api.answerBookingEvent({ ...ref, eventId, answer: "no" }, guest)
    }
  },
  answerInvitation: { ...each(saidAlike, false), ...each(saidAboutWhole, false) },
  answerRequest: {
    "a yes": async (test) => {
      const { ref, requestId } = await booked(test, { requiresConfirmation: true })
      const said = { bookingId: ref.bookingId, requestId, status: "confirmed" } as const
      return async () => test.api.answerRequest(said, test.as("maya"))
    },
    "a no": async (test) => {
      const { ref, requestId } = await booked(test, { requiresConfirmation: true })
      const said = { bookingId: ref.bookingId, requestId, status: "declined", reason: "Fully booked" } as const
      return async () => test.api.answerRequest(said, test.as("maya"))
    },
    ...Object.fromEntries(
      (["confirmed", "declined"] as const).map((status): [string, Scene] => [
        `${status}, for a series as a whole`,
        async (test) => {
          const { ref } = await join(test, await open(test, { ...whole, requiresConfirmation: true }), "Ann")
          const { booking } = await test.api.getBooking(ref, guest)
          const said = { bookingId: ref.bookingId, requestId: booking.requestId!, status }
          return async () => test.api.answerRequest(said, test.as("maya"))
        }
      ])
    )
  },
  promoteBooking: {
    "someone who waits for a series as a whole": async (test) => {
      const opened = await open(test, { ...whole, waitlist: {} })
      await join(test, opened, "Ann")
      const { ref } = await join(test, opened, "Bo")
      return async () => test.api.promoteBooking({ bookingId: ref.bookingId }, test.as("maya"))
    },
    "someone who waits for every date": async (test) => {
      const opened = await open(test, { ...weekly, waitlist: {} })
      await join(test, opened, "Ann")
      const { ref } = await join(test, opened, "Bo")
      return async () => test.api.promoteBooking({ bookingId: ref.bookingId }, test.as("maya"))
    }
  },
  promoteBookingEvent: {
    "someone who waits": async (test) => {
      const opened = await open(test, { waitlist: {} })
      await join(test, opened, "Ann")
      const { ref, eventId } = await join(test, opened, "Bo")
      return async () => test.api.promoteBookingEvent({ bookingId: ref.bookingId, eventId }, test.as("maya"))
    }
  }
}

describe.each(Object.entries(scenes))("%s, sent twice", (call, some) => {
  it.each(Object.entries(some))("%s", async (_, arrange) => {
    const test = setup(adminSeesAll) as TestApp
    const send = await arrange(test)
    const first = await send()
    await test.forget()
    const saved = await test.rowsOf(test.models)
    // Later, so a moment that's saved again would show.
    vi.setSystemTime(Date.now() + 60_000)
    expect(await send()).toEqual(first)
    expect(await test.sent()).toEqual([])
    expect(await test.rowsOf(test.models)).toEqual(saved)
    // A host can let someone in past the last seat.
    await checkEverything(test, undefined, { seats: !call.startsWith("promote") })
  })
})

describe("an answer to a held place that isn't the one they gave", () => {
  type Offer = Awaited<ReturnType<typeof offered>>
  type Before = (test: TestApp, offer: Offer) => Promise<unknown>
  const say =
    (said: Said): Before =>
    async ({ api }, { ref }) =>
      api.answerInvitation({ ...ref, ...said }, guest)
  const both = (first: Before, second: Before): Before => {
    return async (test, offer) => {
      await first(test, offer)
      await second(test, offer)
    }
  }
  const cancelEvent: Before = async ({ api, as }, { eventId }) => api.cancelEvent({ eventId }, as("maya"))
  const cancelByHost: Before = async ({ api, as }, { ref: { bookingId } }) =>
    api.cancelBooking({ bookingId }, as("maya"))

  it.each<[string, Before, Said, string]>([
    ["a no after a yes", say({ answer: "yes" }), { answer: "no" }, "CONFLICT"],
    ["a yes after a no", say({ answer: "no" }), { answer: "yes" }, "CONFLICT"],
    ["a yes with another comment", say({ answer: "yes" }), { answer: "yes", comment: "Hi" }, "CONFLICT"],
    ["a no with another comment", say({ answer: "no" }), { answer: "no", comment: "Hi" }, "CONFLICT"],
    ["a yes, once the event is cancelled", both(say({ answer: "yes" }), cancelEvent), { answer: "yes" }, "CONFLICT"],
    ["a no, once the event is cancelled", cancelEvent, { answer: "no" }, "CONFLICT"],
    ["a yes, once a host cancelled it", both(say({ answer: "yes" }), cancelByHost), { answer: "yes" }, "CONFLICT"],
    ["a no, once a host cancelled it", cancelByHost, { answer: "no" }, "CONFLICT"],
    ["a no that came too late", async ({ goTo }) => goTo(at("2027-01-04T09:30")), { answer: "no" }, "CLOSED"],
    ["a yes that came too late", async ({ goTo }) => goTo(at("2027-01-04T09:30")), { answer: "yes" }, "CLOSED"]
  ])("%s", async (_, before, said, code) => {
    const test = setup(adminSeesAll) as TestApp
    const offer = await offered(test)
    await before(test, offer)
    await test.forget()
    expect(await refusal(test.api.answerInvitation({ ...offer.ref, ...said }, guest))).toBe(code)
    expect(await test.sent()).toEqual([])
    await checkEverything(test)
  })

  it("is about one date in the same way", async () => {
    const test = setup(adminSeesAll) as TestApp
    const offer = await offered(test)
    await say({ answer: "yes" })(test, offer)
    await cancelEvent(test, offer)
    const again = { ...offer.ref, eventId: offer.eventId, answer: "yes" } as const
    expect(await refusal(test.api.answerBookingEvent(again, guest))).toBe("CONFLICT")
  })

  it("is about the dates that a host moved since", async () => {
    const test = setup(adminSeesAll) as TestApp
    const { ref, eventId } = await offered(test, whole)
    await say({ answer: "yes" })(test, { ref, eventId })
    /** Whether what they said is about the time that each date has now. */
    const answered = async () => {
      const rows = await test.db.findMany<AttendeeRow>({
        model: attendeeModel,
        where: [{ field: "bookingId", value: ref.bookingId }],
        sortBy: { field: "startTime", direction: "asc" }
      })
      return rows.map(({ answeredAt }) => answeredAt !== null)
    }
    const [, second] = (await test.api.getBooking(ref, guest)).events
    const { seriesId } = (await test.api.getEvent({ eventId }, test.as("maya"))).event
    const later = { seriesId: seriesId!, fromEventId: second!.id, startTime: "2027-01-12T14:00" }
    await test.api.updateSeries(later, test.as("maya"))
    expect(await answered()).toEqual([true, false, false])
    expect(await refusal(test.api.answerInvitation({ ...ref, answer: "yes" }, guest))).toBe("CONFLICT")
    await test.api.answerBookingEvent({ ...ref, eventId, answer: "yes" }, guest)
    expect(await answered()).toEqual([true, true, true])
    await checkEverything(test)
  })

  it("is about every place they took", async () => {
    const test = setup(adminSeesAll) as TestApp
    const { ref, eventId } = await offered(test, weekly)
    const statuses = ({ events }: Awaited<ReturnType<Api["getBooking"]>>) => events.map(({ status }) => status)
    await test.api.answerBookingEvent({ ...ref, eventId, answer: "no" }, guest)
    await say({ answer: "yes" })(test, { ref, eventId })
    await test.forget()
    // They said no to one date only, so this isn't the same, and they'd think that the others are given up.
    expect(await refusal(test.api.answerInvitation({ ...ref, answer: "no" }, guest))).toBe("CONFLICT")
    const again = await test.api.answerInvitation({ ...ref, answer: "yes" }, guest)
    expect(statuses(again)).toEqual(["cancelled", "confirmed", "confirmed"])
    // Now they've said something else about one of them.
    await test.api.answerBookingEvent({ ...ref, eventId: again.events[1]!.id, answer: "yes", comment: "Late" }, guest)
    expect(await refusal(test.api.answerInvitation({ ...ref, answer: "yes" }, guest))).toBe("CONFLICT")
    await checkEverything(test)
  })

  it("isn't given by someone who never waited and cancels", async () => {
    const test = setup(adminSeesAll) as TestApp
    const { ref, eventId } = await join(test, await open(test, weekly), "Ann")
    await test.api.cancelBookingEvent({ ...ref, eventId }, guest)
    // Two dates are left, so this can't look as if they gave up all of them.
    expect(await refusal(test.api.answerInvitation({ ...ref, answer: "no" }, guest))).toBe("CONFLICT")
  })
})
