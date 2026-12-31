import { isSqlite } from "@better-apps/testing/database"
import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { at, guest, limitQueries, openForBooking, plansOf, refusal, setup, stopTheClock, visitor } from "../test/app.js"
import { pagesOf } from "./pagesOf.js"
import { attendeeModel, bookingModel, eventModel } from "./schema.js"

stopTheClock()

const dayAt = (day: number, time = "10:00") => at(`2027-01-${String(day).padStart(2, "0")}T${time}`)

describe("listBookings", () => {
  it("lists what's ahead for its hosts, the soonest first, a page at a time", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    for (const day of [8, 5, 7, 6]) {
      await test.api.book({ eventTypeId, startTime: dayAt(day), ...visitor }, guest)
    }
    const page = async (input: object = {}) => test.api.listBookings({ limit: 3, ...input }, test.as("maya"))
    const first = await page()
    const days = ({ bookings }: Awaited<ReturnType<typeof page>>) =>
      bookings.map(({ events }) => events[0]!.startTime.getUTCDate())
    expect(days(first)).toEqual([5, 6, 7])
    expect(first.bookings[0]).toMatchObject({ booking: { name: "Vic Visitor" }, viewer: { role: "host" } })
    const second = await page({ cursor: first.cursor })
    expect(days(second)).toEqual([8])
    expect(second.cursor).toBeNull()
    expect(days(await page({ direction: "desc", limit: 10 }))).toEqual([8, 7, 6, 5])
    expect(days(await page({ from: dayAt(6), to: dayAt(7) }))).toEqual([6])
  })

  it("shows what's on now, and what's over only when it's asked for", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { durationMinutes: 60 })
    await test.api.book({ eventTypeId, startTime: dayAt(5), ...visitor }, guest)
    const count = async (input: object = {}) => (await test.api.listBookings(input, test.as("maya"))).bookings.length
    await test.goTo(dayAt(5, "10:30"))
    expect(await count()).toBe(1)
    await test.goTo(dayAt(5, "11:00"))
    expect(await count()).toBe(0)
    expect(await count({ from: dayAt(4) })).toBe(1)
    expect(await count({ direction: "desc" })).toBe(1)
  })

  it("finds bookings by status, by who's coming, by event type and by what changed", async () => {
    const test = setup()
    const first = await openForBooking(test)
    const second = await openForBooking(test)
    const kept = await test.api.book({ eventTypeId: first.id, startTime: dayAt(5), ...visitor }, guest)
    const gone = await test.api.book(
      { eventTypeId: second.id, startTime: dayAt(6), name: "Kim_Lee", email: "kim@client.test" },
      guest
    )
    await test.goTo(dayAt(4, "09:00"))
    await test.api.cancelBooking({ bookingId: gone.booking.id }, test.as("maya"))
    const ids = async (input: object) =>
      (await test.api.listBookings(input, test.as("maya"))).bookings.map(({ booking }) => booking.id)
    expect(await ids({ status: "confirmed" })).toEqual([kept.booking.id])
    expect(await ids({ status: "cancelled" })).toEqual([gone.booking.id])
    expect(await ids({ status: ["confirmed", "cancelled"] })).toHaveLength(2)
    expect(await ids({ status: [] })).toEqual([])
    expect(await ids({ search: "kim_" })).toEqual([gone.booking.id])
    expect(await ids({ search: "VIC@" })).toEqual([kept.booking.id])
    expect(await ids({ eventTypeId: [first.id] })).toEqual([kept.booking.id])
    expect(await ids({ eventId: gone.events[0]!.id })).toEqual([gone.booking.id])
    expect(await ids({ updatedAfter: dayAt(4, "08:30") })).toEqual([gone.booking.id])
    expect(await ids({ hostId: "theo" })).toEqual([])
  })

  it("lets the app's rule show some bookings, and shows the same ones when they're opened", async () => {
    const test = setup({
      additionalFields: z.object({ studio: z.string() }),
      canViewBooking: ({ actor }) =>
        actor.roles.includes("desk") && [{ additionalFields: { studio: ["north"] } }, { hostId: "theo" }]
    })
    const { id: eventTypeId } = await openForBooking(test)
    const { id: withTheo } = await openForBooking(test, {}, { hostId: "theo" })
    const book = async (id: string, day: number, studio: string) =>
      (await test.api.book({ eventTypeId: id, startTime: dayAt(day), ...visitor, additionalFields: { studio } }, guest))
        .booking.id
    const north = await book(eventTypeId, 5, "north")
    const south = await book(eventTypeId, 6, "south")
    const theos = await book(withTheo, 7, "south")
    const { bookings } = await test.api.listBookings({}, test.as("priya"))
    expect(bookings.map(({ booking }) => booking.id)).toEqual([north, theos])
    expect(bookings[0]).toMatchObject({ viewer: { role: null, canManage: false, canCancel: false } })
    const open = async (bookingId: string) => test.api.getBooking({ bookingId }, test.as("priya"))
    expect((await open(theos)).booking.id).toBe(theos)
    expect(await refusal(open(south))).toBe("NOT_FOUND")
    expect((await test.api.listBookings({ mine: true }, test.as("priya"))).bookings).toEqual([])
    expect(
      (await test.api.listBookings({ additionalFields: { studio: "south" } }, test.as("priya"))).bookings
    ).toHaveLength(1)
    expect((await test.api.listEvents({}, test.as("priya"))).events).toHaveLength(2)
  })

  it("shows people what they booked anywhere, and never another organization's", async () => {
    const test = setup({ canViewBooking: () => true })
    const atStudio = await openForBooking(test)
    const alone = await openForBooking(test, {}, { hostId: "hal" })
    await test.api.book({ eventTypeId: atStudio.id, startTime: dayAt(5) }, test.as("sam"))
    await test.api.book({ eventTypeId: alone.id, startTime: dayAt(6) }, test.as("sam"))
    const count = async (userId: string, input: object = {}) =>
      (await test.api.listBookings(input, test.as(userId))).bookings.length
    expect(await count("sam")).toBe(2)
    expect(await count("sam", { orgId: "acme" })).toBe(1)
    expect(await count("ada")).toBe(1)
    expect(await count("gus")).toBe(0)
    expect(await count("gus", { orgId: "acme" })).toBe(0)
    expect(await refusal(test.api.listBookings({}, guest))).toBe("UNAUTHENTICATED")
    expect((await test.api.listBookings({ orgId: "acme" })).bookings).toHaveLength(1)
  })

  it("keeps to the organization someone is in, with a status too", async () => {
    const test = setup()
    const { event } = await test.api.createEvent(
      { title: "Open mat", startTime: dayAt(6), durationMinutes: 60, capacity: 5 },
      test.as("maya")
    )
    await test.api.invite({ eventId: event.id, people: [{ userId: "theo" }] }, test.as("maya"))
    const list = async (input: object, orgId: string) =>
      (await test.api.listBookings(input, { actor: { ...test.identity.actor("theo"), orgId } })).bookings.length
    for (const input of [{}, { status: "invited" }, { status: ["invited", "declined", "cancelled"] }]) {
      expect(await list(input, "acme")).toBe(1)
      expect(await list(input, "globex")).toBe(0)
    }
  })

  it("asks for any statuses in a query that's short enough for Cloudflare D1", async () => {
    const test = setup({
      additionalFields: z.object({ studio: z.string() }),
      canViewBooking: () => [{ additionalFields: { studio: ["north"] } }, { hostId: "theo" }, { hostId: "priya" }]
    })
    const { id: eventTypeId } = await openForBooking(test)
    const { events } = await test.api.book(
      { eventTypeId, startTime: dayAt(5), ...visitor, additionalFields: { studio: "north" } },
      guest
    )
    const eventId = events[0]!.id
    const all = ["confirmed", "pending", "invited", "declined", "cancelled"] as const
    const counted = limitQueries(test.database)
    for (let which = 1; which < 2 ** all.length; which += 1) {
      const status = all.filter((_, index) => Math.floor(which / 2 ** index) % 2 === 1)
      const about = { search: "vic", updatedAfter: dayAt(1), additionalFields: { studio: "north" }, eventId }
      const { result } = await counted(async () =>
        test.api.listBookings({ status, ...about, limit: 100 }, test.as("maya"))
      )
      expect(result.bookings).toHaveLength(status.includes("confirmed") ? 1 : 0)
    }
  })

  it("leaves nothing out and shows nothing twice when a rule lets a few through", async () => {
    const test = setup({
      additionalFields: z.object({ vip: z.boolean() }),
      canViewBooking: () => ({ additionalFields: { vip: true } })
    })
    const { id: eventTypeId } = await openForBooking(test)
    const vips: string[] = []
    for (let index = 0; index < 48; index += 1) {
      const vip = index % 7 === 0
      const startTime = new Date(dayAt(5 + Math.floor(index / 16), "09:00").getTime() + (index % 16) * 30 * 60_000)
      const { booking } = await test.api.book({ eventTypeId, startTime, ...visitor, additionalFields: { vip } }, guest)
      vips.push(...(vip ? [booking.id] : []))
    }
    const found: string[] = []
    let cursor: string | null | undefined
    while (cursor !== null) {
      const page = await test.api.listBookings({ limit: 2, ...(cursor ? { cursor } : {}) }, test.as("priya"))
      found.push(...page.bookings.map(({ booking }) => booking.id))
      cursor = page.cursor
    }
    expect(found).toEqual(vips)
  })

  it("finds the three of 12,000 that a rule lets through, and none when there are none", async () => {
    let level = "gold"
    const test = setup({
      additionalFields: z.object({ level: z.string() }),
      canViewBooking: () => ({ additionalFields: { level } })
    })
    const { id: eventTypeId } = await openForBooking(test)
    const made = { eventTypeId, startTime: dayAt(5, "09:00"), ...visitor, additionalFields: { level: "blue" } }
    await test.api.book(made, guest)
    const [event, booking, place] = await Promise.all([
      test.db.findOne({ model: eventModel, where: [] }),
      test.db.findOne({ model: bookingModel, where: [] }),
      test.db.findOne({ model: attendeeModel, where: [{ field: "role", value: "attendee" }] })
    ])
    const golden = ["b10", "b5000", "b11990"]
    const copies = Array.from({ length: 11_999 }, (_, index) => ({
      id: `b${index}`,
      startTime: new Date(dayAt(5).getTime() + index * 60_000)
    }))
    for (const some of pagesOf(copies, 1000)) {
      await test.db.createMany({
        model: eventModel,
        data: some.map(({ id, startTime }) => ({ ...event, id: `e${id}`, startTime }))
      })
      await test.db.createMany({
        model: bookingModel,
        data: some.map(({ id }) => ({
          ...booking,
          id,
          key: `key-${id}`,
          additionalFields: { level: golden.includes(id) ? "gold" : "blue" }
        }))
      })
      await test.db.createMany({
        model: attendeeModel,
        data: some.map(({ id, startTime }) => ({ ...place, id: `p${id}`, bookingId: id, eventId: `e${id}`, startTime }))
      })
    }
    const list = async (input: object) => {
      const { bookings, cursor } = await test.api.listBookings(input, test.as("priya"))
      return { ids: bookings.map((one) => one.booking.id), cursor }
    }
    const first = await list({ limit: 2 })
    expect(first.ids).toEqual(golden.slice(0, 2))
    expect(await list({ limit: 2, cursor: first.cursor })).toEqual({ ids: golden.slice(2), cursor: null })
    expect((await list({ direction: "desc" })).ids).toEqual([...golden].reverse())
    level = "platinum"
    expect(await list({})).toEqual({ ids: [], cursor: null })
  })

  it("has the same bookings whichever way it's paged, near and far ahead", async () => {
    const test = setup()
    const klass = { durationMinutes: 60, capacity: 20, isPublic: true, timeZone: "Europe/London" }
    const ofMaya: string[] = []
    // Some start this week, and others months from now.
    for (const [index, day] of ["01-05", "01-08", "01-14", "02-20", "05-01"].entries()) {
      const repeats = { recurrence: `FREQ=WEEKLY;COUNT=${3 + index}`, bookedAsWhole: index % 2 === 1 }
      const { seriesId } = await test.api.createEvent(
        { ...klass, title: day, startTime: `2027-${day}T1${index}:00`, hosts: [{ userId: "maya" }], ...repeats },
        test.as("ada")
      )
      ofMaya.push(seriesId!)
      for (const name of ["a", "b", "c", "d"].slice(index % 3)) {
        await test.api.book({ seriesId: seriesId!, name, email: `${name}${day}@client.test` }, guest)
      }
    }
    const list = async (input: object) => test.api.listBookings(input, test.as("maya"))
    const times = { from: "2027-01-01T00:00:00Z", to: "2027-09-01T00:00:00Z" }
    const filters = [
      {},
      times,
      { seriesId: ofMaya[3]! },
      { seriesId: ofMaya },
      { hostId: "maya" },
      { status: ["confirmed"] }
    ]
    for (const filter of filters) {
      for (const direction of ["asc", "desc"] as const) {
        const { bookings: all } = await list({ ...filter, direction, limit: 100 })
        expect(all.length).toBeGreaterThan(1)
        const paged: typeof all = []
        let cursor: string | null | undefined
        while (cursor !== null) {
          const page = await list({ ...filter, direction, limit: 3, ...(cursor ? { cursor } : {}) })
          paged.push(...page.bookings)
          cursor = page.cursor
        }
        expect(paged.map(({ booking }) => booking.id)).toEqual(all.map(({ booking }) => booking.id))
      }
    }
  })
})

describe("listEvents", () => {
  it("lists what someone hosts or attends, and finds it by its words", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { title: "Epee lesson", description: "Bring a mask" })
    const { events } = await test.api.book({ eventTypeId, startTime: dayAt(5) }, test.as("sam"))
    const eventId = events[0]!.id
    const ids = async (userId: string, input: object = {}) =>
      (await test.api.listEvents(input, test.as(userId))).events.map(({ id }) => id)
    expect(await ids("maya")).toEqual([eventId])
    expect(await ids("sam")).toEqual([eventId])
    expect(await ids("theo")).toEqual([])
    expect(await ids("maya", { search: "MASK" })).toEqual([eventId])
    expect(await ids("maya", { search: "foil" })).toEqual([])
    await test.api.cancelEvent({ eventId }, test.as("maya"))
    expect(await ids("maya")).toEqual([])
    expect(await ids("maya", { status: "cancelled" })).toEqual([eventId])
    expect(await refusal(test.api.listEvents({ cursor: "nonsense" }, test.as("maya")))).toBe("INVALID_INPUT")
  })

  it.skipIf(!isSqlite)(
    "finds someone's own places in a page of events around their time, and not all they ever had",
    async () => {
      const test = setup()
      const { id: eventTypeId } = await openForBooking(test)
      for (const day of [5, 6]) {
        await test.api.book({ eventTypeId, startTime: dayAt(day), ...visitor }, guest)
      }
      await test.forget()
      const plans = await plansOf(test.database, async () => {
        const { events } = await test.api.listEvents({}, test.as("maya"))
        expect(events).toHaveLength(2)
      })
      expect(plans.filter((plan) => plan.includes("SCAN btapSchedulingEventAttendee"))).toEqual([])
      expect(plans.filter((plan) => /^SEARCH btapSchedulingEventAttendee [^,]*\(userId=\?\)/.test(plan))).toEqual([])
      expect(plans.some((plan) => plan.includes("(userId=? AND startTime>? AND startTime<?)"))).toBe(true)
    }
  )

  it.skipIf(!isSqlite)("finds the bookings of a host from what they host, and not among everyone's", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: dayAt(5), ...visitor }, guest)
    await test.forget()
    const plans = await plansOf(test.database, async () => {
      const { bookings } = await test.api.listBookings({}, test.as("maya"))
      expect(bookings).toHaveLength(1)
    })
    expect(plans.length).toBeGreaterThan(0)
    expect(plans.filter((plan) => /SCAN btapScheduling(EventAttendee|Event|Booking)\b(?! USING)/.test(plan))).toEqual(
      []
    )
    // Not everything the organization has on.
    expect(plans.filter((plan) => plan.includes("(orgId=? AND startTime"))).toEqual([])
  })

  it.skipIf(!isSqlite)("reads an organization once for someone who can see everything in it", async () => {
    const test = setup({ canView: () => true, canViewBooking: ({ actor }) => actor.roles.includes("admin") })
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: dayAt(5), ...visitor }, guest)
    await test.forget()
    // The parts of the query: each is one more way in which someone can see a booking.
    const partsFor = async (userId: string) => {
      const plans = await plansOf(test.database, async () => {
        const { bookings } = await test.api.listBookings({ orgId: "acme" }, test.as(userId))
        expect(bookings).toHaveLength(1)
      })
      return plans.filter((plan) => plan.includes("CO-ROUTINE part")).length
    }
    expect(await partsFor("ada")).toBe(0)
    expect(await partsFor("maya")).toBeGreaterThan(1)
  })

  it.skipIf(!isSqlite)("starts from the few that match, and not from everything an organization has", async () => {
    const test = setup({ canView: () => true, canViewBooking: ({ actor }) => actor.roles.includes("admin") })
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: dayAt(5), ...visitor }, guest)
    const whole = { title: "Epee", ...mondays, bookedAsWhole: true, isPublic: true, requiresConfirmation: true }
    const seriesId = (await test.api.createEvent(whole, test.as("maya"))).seriesId!
    await test.api.book({ seriesId, name: "Bo", email: "bo@client.test" }, guest)
    await test.forget()
    const plansFor = async (input: object, found: number) => {
      const plans = await plansOf(test.database, async () => {
        const { bookings } = await test.api.listBookings({ orgId: "acme", ...input }, test.as("ada"))
        expect([input, bookings.length]).toEqual([input, found])
      })
      // The first few read what the caller can see.
      return plans.filter((plan) => plan.includes("USE TEMP B-TREE FOR ORDER BY")).join(", ")
    }
    const asked: [object, number][] = [
      [{ status: "pending" }, 1],
      [{ status: "declined" }, 0],
      [{ status: "cancelled" }, 0],
      [{ status: ["declined", "waitlisted", "offered"] }, 0],
      [{ status: "pending", seriesId }, 1],
      [{ search: "bo" }, 1]
    ]
    for (const [input, found] of asked) {
      const plans = await plansFor(input, found)
      expect([input, /SCAN btapScheduling(EventAttendee|Event|Booking)\b(?! USING)/.exec(plans)]).toEqual([input, null])
      // Everyone's places at that time are only read by an index that says whose booking each is.
      const isRead = /(?<!COVERING )INDEX btapSchedulingEventAttendee_orgId_startTime_bookingId_idx/.exec(plans)
      expect([input, isRead]).toEqual([input, null])
    }
  })

  it("shows someone who can see every booking what they host or are in besides those", async () => {
    const test = setup({ canView: () => false, canViewBooking: () => true })
    const { id: eventTypeId } = await openForBooking(test)
    const { events } = await test.api.book({ eventTypeId, startTime: dayAt(5), ...visitor }, guest)
    const { event } = await test.api.createEvent(
      { title: "Team meeting", startTime: dayAt(6), durationMinutes: 60 },
      test.as("maya")
    )
    await test.api.invite({ eventId: event.id, people: [{ userId: "theo" }] }, test.as("maya"))
    const list = async (userId: string) =>
      (await test.api.listEvents({ orgId: "acme" }, test.as(userId))).events.map(({ id }) => id)
    const booked = events[0]!.id
    expect(await list("maya")).toEqual([booked, event.id])
    expect(await list("theo")).toEqual([booked, event.id])
    expect(await list("priya")).toEqual([booked])
  })

  it("takes as many event types as one call allows, within what Cloudflare D1 binds", async () => {
    const test = setup()
    const { id } = await openForBooking(test)
    await test.api.book({ eventTypeId: id, startTime: dayAt(5), ...visitor }, guest)
    const eventTypeId = [id, ...Array.from({ length: 99 }, (_, index) => `other${index}`)]
    const limited = limitQueries(test.database)
    const { result } = await limited(async () => test.api.listEvents({ eventTypeId }, test.as("maya")))
    expect(result.events).toHaveLength(1)
    const bookings = await limited(async () => test.api.listBookings({ eventTypeId }, test.as("maya")))
    expect(bookings.result.bookings).toHaveLength(1)
  })

  it("takes as many values of the app's own fields as one call allows, within what Cloudflare D1 binds", async () => {
    const test = setup({
      metadata: { event: z.object({ room: z.string() }) },
      additionalFields: z.object({ level: z.string() })
    })
    const { id: eventTypeId } = await openForBooking(test)
    const level = { level: "Level 7" }
    const { events } = await test.api.book(
      { eventTypeId, startTime: dayAt(5), additionalFields: level, ...visitor },
      guest
    )
    await test.api.updateEvent({ eventId: events[0]!.id, metadata: { room: "Room 7" } }, test.as("maya"))
    const hundred = (name: string) => Array.from({ length: 100 }, (_, index) => `${name} ${index}`)
    const limited = limitQueries(test.database)
    const { result } = await limited(async () =>
      test.api.listEvents({ metadata: { room: hundred("Room") } }, test.as("maya"))
    )
    expect(result.events).toHaveLength(1)
    const additionalFields = { level: hundred("Level") }
    const found = await limited(async () => test.api.listBookings({ additionalFields }, test.as("maya")))
    expect(found.result.bookings).toHaveLength(1)
  })

  it("takes as few queries for fifty events as for one", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { durationMinutes: 15 })
    const startTime = (index: number) =>
      new Date(dayAt(5 + Math.floor(index / 30), "09:00").getTime() + (index % 30) * 15 * 60_000)
    await test.api.book({ eventTypeId, startTime: startTime(0), ...visitor }, guest)
    const counted = limitQueries(test.database)
    const list = async () => counted(async () => test.api.listEvents({ limit: 100 }, test.as("maya")))
    const one = await list()
    for (let index = 1; index < 50; index += 1) {
      await test.api.book({ eventTypeId, startTime: startTime(index), ...visitor }, guest)
    }
    const fifty = await list()
    expect(fifty.result.events).toHaveLength(50)
    expect(fifty.queries).toBe(one.queries)
  })
})

const mondays = { startTime: dayAt(11, "18:00"), recurrence: "FREQ=WEEKLY;COUNT=3", timeZone: "UTC", isPublic: true }

describe("a list about something that's named", () => {
  /** A series at the studio and one of Hal, who works alone. */
  async function open() {
    const test = setup({ canView: ({ actor }) => actor?.orgId === "acme" })
    const repeat = async (title: string, userId: string, more: object = {}) =>
      (await test.api.createEvent({ title, ...mondays, ...more }, test.as(userId))).seriesId!
    const own = await repeat("Epee", "maya")
    const alone = await repeat("Foil", "hal")
    const hidden = await repeat("Staff only", "maya", { isPublic: false })
    /** How many dates and how many series someone finds. */
    const count = async (seriesId: string | string[], as?: object) => {
      const { events } = await test.api.listEvents({ seriesId }, as)
      const { series } = await test.api.listSeries({ seriesId }, as)
      return [events.length, series.length]
    }
    return { test, own, alone, hidden, count }
  }

  it("finds it in whichever organization it is, also for visitors and the app's own server", async () => {
    const { test, own, alone, count } = await open()
    for (const as of [guest, undefined, test.as("maya"), test.as("gus"), test.as("sam"), test.as("hal")]) {
      expect([await count(own, as), await count(alone, as)]).toEqual([
        [3, 1],
        [3, 1]
      ])
    }
  })

  it("gives a visitor as little about a hidden one as about one that doesn't exist", async () => {
    const { test, own, hidden, count } = await open()
    const nowhere = crypto.randomUUID()
    for (const as of [guest, test.as("gus"), test.as("sam")]) {
      expect([await count(hidden, as), await count(nowhere, as)]).toEqual([
        [0, 0],
        [0, 0]
      ])
      expect(await count([own, hidden, nowhere], as)).toEqual([3, 1])
    }
    expect(await count(hidden, test.as("theo"))).toEqual([3, 1])
    expect(await count([], guest)).toEqual([0, 0])
    expect(await refusal(test.api.listEvents({}, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(test.api.listSeries({ hostId: "maya" }, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(test.api.listBookings({ seriesId: own }, guest))).toBe("UNAUTHENTICATED")
  })

  it("stays in the caller's own organization when it's about things of several, or they say which", async () => {
    const { test, own, alone, count } = await open()
    expect(await count([own, alone], test.as("maya"))).toEqual([3, 1])
    expect(await count([own, alone], test.as("hal"))).toEqual([3, 1])
    expect(await count([own, alone], test.as("gus"))).toEqual([0, 0])
    expect((await test.api.listEvents({ seriesId: own, orgId: "globex" }, test.as("maya"))).events).toEqual([])
    expect((await test.api.listEvents({ seriesId: own, orgId: "acme" }, guest)).events).toHaveLength(3)
  })

  it("says whether someone can make events in the organization that it shows", async () => {
    const { test, own, alone } = await open()
    const canCreate = async (as: object, input: object = {}) => (await test.api.listEvents(input, as)).canCreate
    expect([await canCreate(test.as("gus")), await canCreate(test.as("gus"), { seriesId: own })]).toEqual([true, false])
    expect([await canCreate(test.as("maya")), await canCreate(test.as("maya"), { seriesId: own })]).toEqual([
      true,
      true
    ])
    expect(await canCreate(test.as("maya"), { seriesId: alone })).toBe(false)
    expect(await canCreate(test.as("hal"), { seriesId: alone })).toBe(true)
  })

  it("does so for bookings, by their event, series, event type or room", async () => {
    const { test, alone } = await open()
    const hal = test.as("hal")
    const { resource } = await test.api.createResource({}, hal)
    const { id: eventTypeId } = await openForBooking(test, { resourceIds: [resource.id] }, { hostId: "hal" })
    await test.api.book({ eventTypeId, startTime: dayAt(5) }, test.as("sam"))
    await test.api.book({ seriesId: alone }, test.as("sam"))
    const [first] = (await test.api.listEvents({ seriesId: alone }, hal)).events
    const count = async (input: object, as?: object) => (await test.api.listBookings(input, as)).bookings.length
    for (const as of [hal, undefined, test.as("sam")]) {
      expect(await count({ seriesId: alone }, as)).toBe(1)
      expect(await count({ eventId: first!.id }, as)).toBe(1)
      expect(await count({ eventTypeId }, as)).toBe(1)
      expect(await count({ resourceId: resource.id }, as)).toBe(1)
    }
    expect(await count({ eventTypeId }, test.as("maya"))).toBe(0)
  })
})

describe("appointments and what hosts made", () => {
  it("each go by their own rule, which isn't asked about the other kind", async () => {
    const asked: string[] = []
    const test = setup({
      canView: ({ type }) => asked.push(`canView ${type}`) === 0,
      canViewBooking: () => asked.push("canViewBooking") === 0
    })
    const about = async (input: object) => {
      asked.length = 0
      await test.api.listEvents(input, test.as("maya"))
      return [...asked].sort()
    }
    expect(await about({})).toEqual(["canView event", "canViewBooking"])
    expect(await about({ hasEventType: true })).toEqual(["canViewBooking"])
    expect(await about({ hasEventType: false })).toEqual(["canView event"])
  })

  it("are found apart, in every list and by the app's own rule", async () => {
    const test = setup({ canViewBooking: ({ actor }) => actor.roles.includes("desk") && [{ hasEventType: false }] })
    const maya = test.as("maya")
    const { id: eventTypeId } = await openForBooking(test, { recurrence: "FREQ=WEEKLY", maxOccurrences: 4 })
    await test.api.book({ eventTypeId, startTime: dayAt(11), recurrenceCount: 2, ...visitor }, guest)
    const seriesId = (await test.api.createEvent({ title: "Epee", ...mondays }, maya)).seriesId!
    const { event } = await test.api.createEvent({ title: "Open mat", startTime: dayAt(12), isPublic: true }, maya)
    await test.api.book({ seriesId, name: "Bo", email: "bo@client.test" }, guest)
    await test.api.book({ eventId: event.id, name: "Lee", email: "lee@client.test" }, guest)
    const count = async (input: object, as = maya) => [
      (await test.api.listEvents(input, as)).events.length,
      (await test.api.listSeries(input, as)).series.length,
      (await test.api.listBookings(input, as)).bookings.length
    ]
    const [all, booked, made] = [
      await count({}),
      await count({ hasEventType: true }),
      await count({ hasEventType: false })
    ]
    expect(booked[0]).toBe(2)
    expect([made[0], made[2]]).toEqual([4, 2])
    expect(all).toEqual(booked.map((own, index) => own + made[index]!))
    expect(await count({ hasEventType: true, seriesId })).toEqual([0, 0, 0])
    expect(await count({ hasEventType: false, eventTypeId })).toEqual([0, 0, 0])
    // A visitor sees none of the appointments, and what's public of the others.
    const events = async (input: object) =>
      (await test.api.listEvents({ orgId: "acme", ...input }, guest)).events.length
    expect([await events({}), await events({ hasEventType: true }), await events({ hasEventType: false })]).toEqual([
      4, 0, 4
    ])
    // Someone at the desk sees who's in what the hosts made, and none of the appointments.
    expect((await test.api.listBookings({}, test.as("priya"))).bookings).toHaveLength(2)
  })
})
