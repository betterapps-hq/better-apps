import { describe, expect, it, vi } from "vite-plus/test"
import { z } from "zod"
import {
  at,
  giveHours,
  guest,
  hostedBy,
  limitQueries,
  openForBooking,
  openTeam,
  refusal,
  setup,
  stopTheClock,
  visitor,
  type TestApp
} from "../test/app.js"
import { checkEverything, tables } from "../test/check.js"
import { pagesOf } from "./pagesOf.js"

stopTheClock()

const dayAt = (day: number, time = "10:00") => at(`2027-01-${String(day).padStart(2, "0")}T${time}`)

/** Everything in the database, as text, to look for someone in. A booking's `key` is random, and can spell a name. */
async function everything({ models, rows }: Pick<TestApp, "models" | "rows">, wanted = /./): Promise<string> {
  const all = await Promise.all(models.filter((model) => wanted.test(model)).map(rows))
  return JSON.stringify(all, (column, value: unknown) => (column === "key" ? undefined : value))
}

/** Calls it until it's done, each time with D1's 50 queries. */
async function finish(test: Pick<TestApp, "database">, part: () => Promise<{ done: boolean }>): Promise<number> {
  const counted = limitQueries(test.database)
  for (let calls = 1; ; calls += 1) {
    if ((await counted(part)).result.done) {
      return calls
    }
  }
}

describe("removeUser", () => {
  it("cancels what's ahead, and clears everything that says who they were", async () => {
    const test = setup({ additionalFields: z.object({ goal: z.string() }) })
    const { id: eventTypeId } = await openForBooking(test)
    const book = async (day: number) =>
      test.api.book(
        {
          eventTypeId,
          startTime: dayAt(day),
          additionalFields: { goal: "Secret plan" },
          idempotencyKey: crypto.randomUUID()
        },
        test.as("sam")
      )
    const past = await book(5)
    const [ahead, ...others] = [await book(7), await book(8), await book(11), await book(12), await book(13)]
    const { booking, events } = await book(14)
    await test.api.cancelBooking({ bookingId: booking.id, reason: "A private reason" }, test.as("sam"))
    await test.api.answerBookingEvent(
      { bookingId: past.booking.id, eventId: past.events[0]!.id, answer: "yes", comment: "A private comment" },
      test.as("sam")
    )
    await test.goTo(dayAt(6))
    await test.forget()
    await finish(test, async () => test.api.removeUser({ userId: "sam" }))
    const sent = await test.sent()
    const cancelled = sent.filter(({ type }) => type === "booking.cancelled")
    expect(cancelled).toHaveLength(1 + others.length)
    expect(cancelled[0]?.data).toMatchObject({
      booking: { userId: null, name: null, email: null },
      endedBy: { type: "system", rule: "removed", userId: null, name: null },
      events: [{ hosts: [{ userId: "maya" }] }]
    })
    expect(sent.at(-1)).toMatchObject({ type: "user.removed", data: { userId: "sam", orgId: null } })
    // Messages that were delivered are core's to keep, so only scheduling's own rows are looked at.
    const rows = JSON.stringify(await test.api.listBookings({ orgId: "acme", from: dayAt(1) }))
    expect(rows).not.toMatch(/sam|Reyes|Secret|private/i)
    expect(await refusal(test.api.getBooking({ bookingId: ahead!.booking.id }, test.as("sam")))).toBe("NOT_FOUND")
    expect((await test.api.getEvent({ eventId: events[0]!.id }, test.as("maya"))).event).toMatchObject({
      status: "cancelled",
      reason: null,
      booking: { name: null }
    })
    // Their time is free again.
    expect(
      (await test.api.book({ eventTypeId, startTime: dayAt(7), ...visitor, additionalFields: { goal: "x" } }, guest))
        .events
    ).toHaveLength(1)
  })

  it("takes a host off event types and deletes their hours, and their events stay", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { events } = await test.api.book({ eventTypeId, startTime: dayAt(5), ...visitor }, guest)
    await finish(test, async () => test.api.removeUser({ userId: "maya" }))
    await test.app.deliverEvents()
    expect((await test.api.getEventType({ eventTypeId })).eventType.hosts).toEqual([])
    expect((await test.api.listSchedules({ userId: "maya" })).schedules).toEqual([])
    expect((await test.api.getEvent({ eventId: events[0]!.id })).event).toMatchObject({
      status: "scheduled",
      hosts: []
    })
    expect((await everything(test)).replace(/"payload":"(?:[^"\\]|\\.)*"/g, "")).not.toContain("maya")
  })

  it("keeps what's in other organizations, and never gives a number out twice", async () => {
    const people = [{ id: "both", name: "Both", email: "both@acme.test", orgId: "acme" }]
    const test = setup({}, { people })
    const atStudio = await openForBooking(test, {}, { hostId: "both" })
    await test.api.updateEventType({ eventTypeId: atStudio.id, title: "Lesson" }, test.as("both"))
    await test.api.book({ eventTypeId: atStudio.id, startTime: dayAt(5), ...visitor }, guest)
    await finish(test, async () => test.api.removeUser({ userId: "both", orgId: "acme" }))
    await test.forget()
    expect(await everything(test, /log$/i)).toContain('"updated"')
    expect(await everything(test, /log$/i)).not.toContain("both")
    expect((await test.api.listSchedules({ userId: "both" })).schedules).toHaveLength(1)
    const again = await openForBooking(test, {}, { hostId: "both" })
    const { events } = await test.api.book({ eventTypeId: again.id, startTime: dayAt(5), ...visitor }, guest)
    expect(events[0]?.hosts[0]?.userId).toBe("both")
    const attendees = await everything(test)
    expect(attendees).toMatch(/"busy_?[nN]umber":2/)
  })
})

describe("removing someone who booked a whole team", () => {
  it("gives ten hosts their turns back in one request", async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `host${index}`)
    const people = ids.map((id) => ({ id, name: id, email: `${id}@acme.test`, orgId: "acme" }))
    const test = setup({}, { people })
    await giveHours(test, ids)
    const together = async () => openTeam(test, hostedBy(...ids), { availabilityMethod: "collective" })
    const [demo, review] = [await together(), await together()]
    const book = async (eventTypeId: string, startTime: Date, as: typeof guest | ReturnType<typeof test.as>) => {
      await test.goTo(new Date(Date.now() + 60_000))
      return test.api.book({ eventTypeId, startTime, ...("request" in as ? visitor : {}) }, as)
    }
    // Each host had their last turn at another time.
    for (const [index, id] of ids.entries()) {
      for (const eventTypeId of [demo, review]) {
        const { events } = await book(
          eventTypeId,
          dayAt(5 + (index % 4), `${9 + (index % 7)}:00`.padStart(5, "0")),
          guest
        )
        await test.api.updateEvent({ eventId: events[0]!.id, hosts: hostedBy(id) })
        await test.api.updateEvent({ eventId: events[0]!.id, startTime: dayAt(15 + index) })
      }
    }
    await book(demo, dayAt(11), test.as("sam"))
    await book(review, dayAt(12), test.as("sam"))
    await finish(test, async () => test.api.removeUser({ userId: "sam" }))
    expect(await test.sent("booking.cancelled")).toHaveLength(2)
  })
})

describe("someone who's removed after a host cancelled", () => {
  it("doesn't come back with the event, whenever it was", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const maya = test.as("maya")
    const cancelled = async (day: number, by: "sam" | "guest") => {
      const who = by === "sam" ? test.as("sam") : guest
      const { events } = await test.api.book({ eventTypeId, startTime: dayAt(day), ...visitor }, who)
      const eventId = events[0]!.id
      await test.api.cancelEvent({ eventId, reason: "I'm ill" }, maya)
      return eventId
    }
    const events = [await cancelled(5, "sam"), await cancelled(7, "sam"), await cancelled(8, "guest")]
    const kept = await cancelled(11, "guest")
    await test.goTo(dayAt(6))
    await test.forget()
    await finish(test, async () => test.api.removeUser({ userId: "sam", orgId: "acme" }))
    const again = async (eventId: string) =>
      test.api.updateEvent({ eventId, status: "scheduled", startTime: dayAt(12) }, maya)
    expect(await refusal(again(events[0]!))).toBe("CONFLICT")
    expect(await refusal(again(events[1]!))).toBe("CONFLICT")
    expect((await again(kept)).event.status).toBe("scheduled")
    await test.app.deliverEvents()
    await finish(test, async () => test.api.removePerson({ id: visitor.email }))
    expect(await refusal(again(events[2]!))).toBe("CONFLICT")
    // Everyone heard of these when the host cancelled them.
    expect(await test.sent("booking.cancelled")).toHaveLength(1)
  })
})

describe("removePerson", () => {
  it("clears an address that booked without an account, and one that was typed for an account", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const first = await test.api.book({ eventTypeId, startTime: dayAt(5), ...visitor }, guest)
    const second = await test.api.book({ eventTypeId, startTime: dayAt(6), email: visitor.email }, test.as("sam"))
    await finish(test, async () => test.api.removePerson({ id: " Vic@client.test" }))
    expect((await test.api.getBooking({ bookingId: first.booking.id })).booking).toMatchObject({
      status: "cancelled",
      name: null,
      email: null
    })
    expect((await test.api.getBooking({ bookingId: second.booking.id })).booking).toMatchObject({
      status: "confirmed",
      name: "Sam Reyes",
      email: null
    })
    expect(await test.sent("person.removed")).toMatchObject([{ data: { id: "vic@client.test" } }])
  })

  it("stops the keys they still have, for what's over as well", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const over = await test.api.book({ eventTypeId, startTime: dayAt(5), ...visitor }, guest)
    const ahead = await test.api.book({ eventTypeId, startTime: dayAt(8), ...visitor }, guest)
    const { booking: others, key: othersKey } = await test.api.book(
      { eventTypeId, startTime: dayAt(11), name: "Lee", email: "lee@client.test" },
      guest
    )
    await test.goTo(dayAt(6))
    await finish(test, async () => test.api.removePerson({ id: visitor.email }))
    for (const { booking, key } of [over, ahead]) {
      expect(await refusal(test.api.getBooking({ bookingId: booking.id, key: key! }, guest))).toBe("NOT_FOUND")
    }
    const kept = await test.api.getBooking({ bookingId: others.id, key: othersKey! }, guest)
    expect(kept.booking.name).toBe("Lee")
  })
})

describe("removeOrganization", () => {
  it("deletes everything it has, and says so for each", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const alone = await openForBooking(test, {}, { hostId: "hal" })
    for (let index = 0; index < 25; index += 1) {
      const startTime = new Date(dayAt(5 + Math.floor(index / 15), "09:00").getTime() + (index % 15) * 30 * 60_000)
      await test.api.book({ eventTypeId, startTime, ...visitor }, index % 2 === 0 ? guest : test.as("sam"))
    }
    await test.api.book({ eventTypeId: alone.id, startTime: dayAt(8) }, test.as("sam"))
    await test.forget()
    expect(await finish(test, async () => test.api.removeOrganization({ orgId: "acme" }))).toBe(3)
    const types = (await test.sent()).map(({ type }) => type)
    const count = (type: string) => types.filter((other) => other === type).length
    expect([count("event.removed"), count("booking.removed"), count("eventType.removed")]).toEqual([25, 25, 1])
    expect(count("organization.removed")).toBe(1)
    expect((await test.api.listBookings({}, test.as("sam"))).bookings).toHaveLength(1)
    // Sam's next number is still the next one.
    const { booking } = await test.api.book({ eventTypeId: alone.id, startTime: dayAt(7) }, test.as("sam"))
    expect(booking.status).toBe("confirmed")
  })
})

describe("an event with very many people", () => {
  it("goes with its organization, a part at a time", async () => {
    const people = Array.from({ length: 250 }, (_, index) => ({ id: `p${index}`, orgId: "acme" }))
    const test = setup({}, { people })
    const maya = test.as("maya")
    const { event } = await test.api.createEvent({ title: "Lecture", startTime: dayAt(5), durationMinutes: 60 }, maya)
    for (const some of pagesOf(people, 50)) {
      await Promise.all(some.map(async ({ id }) => test.api.book({ eventId: event.id }, test.as(id))))
    }
    await test.forget()
    expect(await finish(test, async () => test.api.removeOrganization({ orgId: "acme" }))).toBe(4)
    // One run delivers some of that many messages.
    await test.sent()
    await test.sent()
    const types = (await test.sent()).map(({ type }) => type)
    const count = (type: string) => types.filter((other) => other === type).length
    expect([count("event.removed"), count("booking.removed"), count("organization.removed")]).toEqual([1, 250, 1])
    // Only their last numbers are left.
    expect(await everything(test, /eventAttendee/)).not.toContain(event.id)
  })
})

describe("a series", () => {
  const make = async (test: TestApp, settings: object = {}) => {
    const { seriesId } = await test.api.createEvent(
      {
        title: "Epee",
        startTime: dayAt(5, "18:00"),
        durationMinutes: 60,
        timeZone: "UTC",
        recurrence: "FREQ=WEEKLY",
        isPublic: true,
        ...settings
      },
      test.as("maya")
    )
    return seriesId!
  }

  it("goes with its organization, with each booking once", async () => {
    const test = setup()
    const [seriesId, other] = [await make(test), await make(test, { recurrence: "FREQ=DAILY;COUNT=30" })]
    await test.api.book({ seriesId, ...visitor }, guest)
    await test.api.book({ seriesId: other }, test.as("sam"))
    await test.forget()
    await finish(test, async () => test.api.removeOrganization({ orgId: "acme" }))
    const sent = [...(await test.sent())]
    const of = (type: string) => sent.filter((event) => event.type === type).map(({ data }) => data)
    expect(of("event.removed")).toHaveLength(53 + 30)
    expect(of("booking.removed")).toHaveLength(2)
    expect(of("series.removed")).toHaveLength(2)
    expect(of("series.removed")).toContainEqual({ seriesId, orgId: "acme" })
    expect(await everything(test, /eventSeries|scheduledEvent|^.*booking$/i)).toBe("[[],[],[],[],[]]")
    // Its timer finds nothing to do.
    test.errors.length = 0
    await test.goTo(dayAt(29))
    expect(test.errors).toEqual([])
  })

  it("goes on without a host who's gone, and doesn't say who made it", async () => {
    const test = setup()
    const seriesId = await make(test)
    await test.api.updateSeries({ seriesId, hosts: hostedBy("maya", "theo") })
    await finish(test, async () => test.api.removeUser({ userId: "maya", orgId: "acme" }))
    await test.app.deliverEvents()
    expect((await test.api.getSeries({ seriesId })).series.hosts.map(({ userId }) => userId)).toEqual(["theo"])
    await test.goTo(dayAt(20))
    const { events } = await test.api.listEvents({ seriesId, direction: "desc", limit: 1 }, test.as("ada"))
    expect(events[0]?.startTime).toEqual(at("2028-01-18T18:00"))
    expect(events[0]?.hosts.map(({ userId }) => userId)).toEqual(["theo"])
    expect(await everything(test, /eventSeries|scheduledEvent|log$/i)).not.toContain("maya")
  })

  it("lets go of someone with hundreds of dates, a part at a time", async () => {
    const test = setup()
    const daily = {
      recurrence: "FREQ=DAILY;COUNT=250",
      reminders: [{ minutesBeforeEvent: 60, recipient: "attendees" }]
    }
    const all = [await make(test, daily), await make(test, { ...daily, startTime: dayAt(5, "20:00") })]
    for (const seriesId of all) {
      await test.api.book({ seriesId }, test.as("sam"))
    }
    await test.forget()
    await finish(test, async () => test.api.removeUser({ userId: "sam" }))
    expect(await test.sent("booking.cancelled")).toHaveLength(2)
    expect(await everything(test, /eventAttendee|booking$/i)).not.toContain("sam")
    const { events } = await test.api.listEvents({ seriesId: all[0]!, limit: 100 }, test.as("ada"))
    expect(events).toHaveLength(100)
    expect(events.every(({ coming }) => coming === 0)).toBe(true)
  })

  it("moves to another account with all of its dates", async () => {
    const test = setup()
    const seriesId = await make(test, { recurrence: "FREQ=DAILY;COUNT=250" })
    await test.api.book({ seriesId, name: "Nina", email: "nina@client.test" }, test.as("anon"))
    await finish(test, async () => test.api.moveUser({ fromUserId: "anon", toUserId: "nina" }))
    const { bookings } = await test.api.listBookings({}, test.as("nina"))
    expect(bookings).toHaveLength(1)
    expect(await everything(test, /eventAttendee|booking$/i)).not.toContain('"anon"')
  })
})

describe("a series that's booked as a whole", () => {
  const open = async (settings: object = {}) => {
    const test = setup()
    const maya = test.as("maya")
    const { seriesId } = await test.api.createEvent(
      {
        title: "Epee",
        startTime: dayAt(5, "18:00"),
        durationMinutes: 60,
        timeZone: "UTC",
        recurrence: "FREQ=WEEKLY;COUNT=3",
        bookedAsWhole: true,
        isPublic: true,
        capacity: 2,
        hosts: hostedBy("maya"),
        ...settings
      },
      test.as("ada")
    )
    return { test, maya, seriesId: seriesId! }
  }
  const last = async ({ test, seriesId }: Awaited<ReturnType<typeof open>>) =>
    (await test.api.listEvents({ seriesId, status: ["scheduled", "cancelled"], direction: "desc" }, test.as("ada")))
      .events

  it("gives the seat of someone who's removed to the next one, and hosts hear it once", async () => {
    const opened = await open()
    const { test, maya, seriesId } = opened
    await test.api.book({ seriesId }, test.as("sam"))
    const left = await test.api.book({ seriesId, ...visitor }, guest)
    await test.api.cancelBooking({ bookingId: left.booking.id, key: left.key!, reason: "A private reason" }, guest)
    await test.api.book({ seriesId, person: { userId: "priya" } }, maya)
    await test.goTo(dayAt(5, "19:00"))
    await test.forget()
    await finish(test, async () => test.api.removeUser({ userId: "sam" }))
    const sent = await test.sent("booking.cancelled")
    expect(sent).toHaveLength(1)
    expect(sent[0]!.data).toMatchObject({ booking: { userId: null, name: null }, endedBy: { rule: "removed" } })
    expect((await test.api.getSeries({ seriesId }, maya)).series.seatsLeft).toBe(1)
    await finish(test, async () => test.api.removePerson({ id: visitor.email }))
    await test.app.deliverEvents()
    expect(await everything(test, /eventAttendee|booking$|log$/i)).not.toMatch(/sam|private|client/i)
    await checkEverything(test)
  })

  it("doesn't come back for them when it was cancelled, or gets more dates once it's over", async () => {
    const cancelled = await open()
    const over = await open()
    for (const { test, maya, seriesId } of [cancelled, over]) {
      vi.setSystemTime(at("2027-01-04T08:00"))
      await test.api.book({ seriesId }, test.as("sam"))
      if (test === cancelled.test) {
        await test.api.cancelSeries({ seriesId }, maya)
      } else {
        await test.goTo(dayAt(25))
      }
      await test.forget()
      await finish(test, async () => test.api.removeUser({ userId: "sam" }))
      expect(await test.sent("booking.cancelled")).toEqual([])
      expect(await everything(test, /eventAttendee|booking$/i)).not.toContain("sam")
    }
    vi.setSystemTime(at("2027-01-04T08:00"))
    const [event] = await last(cancelled)
    await cancelled.test.api.updateEvent({ eventId: event!.id, status: "scheduled" }, cancelled.maya)
    expect((await last(cancelled)).map(({ coming }) => coming)).toEqual([0, 0, 0])
    await checkEverything(cancelled.test)
    vi.setSystemTime(dayAt(25))
    await over.test.api.updateSeries({ seriesId: over.seriesId, recurrence: "FREQ=WEEKLY;COUNT=6" }, over.maya)
    expect((await last(over)).map(({ coming }) => coming)).toEqual([0, 0, 0, 1, 1, 1])
    await checkEverything(over.test)
  })

  it("lets go of a request that ran out before anyone was told", async () => {
    const { test, seriesId } = await open({ requiresConfirmation: true, confirmWithin: 60 })
    await test.api.book({ seriesId }, test.as("sam"))
    vi.setSystemTime(at("2027-01-04T10:00"))
    await finish(test, async () => test.api.removeUser({ userId: "sam" }))
    await test.app.deliverEvents()
    expect((await test.sent()).filter(({ type }) => /cancelled|declined/.test(type))).toHaveLength(1)
    expect(await everything(test, /eventAttendee|booking$/i)).not.toContain("sam")
    await checkEverything(test)
  })

  it("clears who let nobody in", async () => {
    const { test, maya, seriesId } = await open({ requiresConfirmation: true, hosts: hostedBy("maya", "theo") })
    const { booking } = await test.api.book({ seriesId }, test.as("sam"))
    const answer = { bookingId: booking.id, requestId: booking.requestId!, status: "declined" as const }
    await test.api.answerRequest(answer, test.as("theo"))
    expect((await test.api.getBooking({ bookingId: booking.id }, maya)).booking.endedBy?.userId).toBe("theo")
    await finish(test, async () => test.api.removeUser({ userId: "theo", orgId: "acme" }))
    await test.app.deliverEvents()
    expect(await everything(test, /eventAttendee|booking$/i)).not.toMatch(/ended\w+":"theo"/i)
    expect(await everything(test, /log$/i)).not.toContain("theo")
  })

  it("moves to another account, also after it was given up", async () => {
    const { test, seriesId } = await open()
    const nina = { name: "Nina", email: "nina@client.test" }
    const { booking } = await test.api.book({ seriesId, ...nina }, test.as("anon"))
    await test.api.cancelBooking({ bookingId: booking.id }, test.as("anon"))
    await test.api.book({ seriesId, ...nina }, test.as("anon"))
    await finish(test, async () => test.api.moveUser({ fromUserId: "anon", toUserId: "nina" }))
    const statuses = (await test.api.listBookings({}, test.as("nina"))).bookings.map(({ booking }) => booking.status)
    expect(statuses.sort()).toEqual(["cancelled", "confirmed"])
    expect(await everything(test, /eventAttendee|booking$/i)).not.toContain('"anon"')
    await checkEverything(test)
  })
})

describe("someone's numbers", () => {
  const remove = {
    removeOrganization: async (test: TestApp) => test.api.removeOrganization({ orgId: "acme" }),
    removeUser: async (test: TestApp) => test.api.removeUser({ userId: "sam", orgId: "acme" })
  }

  it.each(["removeOrganization", "removeUser"] as const)("don't come free with %s", async (call) => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { id: elsewhere } = await openForBooking(test, {}, { hostId: "hal" })
    const sam = test.as("sam")
    const numbers = async () =>
      (await tables(test)).places
        .flatMap(({ userId, busyNumber }) => (userId === "sam" && busyNumber !== null ? [busyNumber] : []))
        .sort((a, b) => a - b)
    const book = async (id: string, day: number) => {
      const { booking, events } = await test.api.book({ eventTypeId: id, startTime: dayAt(day) }, sam)
      return { bookingId: booking.id, eventId: events[0]!.id }
    }
    const first = await book(eventTypeId, 5)
    const other = await book(elsewhere, 6)
    await test.api.rescheduleBooking({ ...other, startTime: dayAt(7) }, sam)
    await book(eventTypeId, 8)
    await test.api.rescheduleBooking({ ...first, startTime: dayAt(11) }, sam)
    const taken = await numbers()
    expect(taken).toEqual([1, 2, 3, 4, 5])
    // Someone who read the second just now could otherwise take the third, without seeing where that one moved to.
    await finish(test, async () => remove[call](test))
    expect(await numbers()).toEqual(taken)
    // An hour later nobody can be that slow, and only the last is needed.
    vi.setSystemTime(at("2027-01-04T09:01"))
    await test.api.rescheduleBooking({ ...other, startTime: dayAt(12) }, sam)
    expect(await numbers()).toEqual([2, 6])
  })
})
