// Hours of a location, such as a club that's open from ten, and the event types that go by them.
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import {
  at,
  everyDay,
  giveHours,
  guest,
  hostedBy,
  limitQueries,
  openTeam,
  refusal,
  setup,
  setupMeanwhile,
  stopTheClock,
  weekdays,
  type TestApp
} from "../test/app.js"
import type { CreateScheduleInput, ListSchedulesInput } from "./callInputs.js"
import type { WeeklyHours } from "./records.js"

stopTheClock()

const allDay = everyDay(["00:00", "24:00"])

/** The North Club in London, which opens at ten and closes at noon. */
const northClub = { userId: null, name: "North Club", timeZone: "Europe/London", hours: everyDay(["10:00", "12:00"]) }

/** Lets admins see and set the hours of anyone, and of locations. */
const adminsManage = {
  canManageSchedules: ({ actor }: { actor: { roles: readonly string[] } }) => actor.roles.includes("admin")
}

type Options = Parameters<typeof setup>[0]

/** Makes a location's hours as the app's own server does. */
async function openLocation({ api }: Pick<TestApp, "api">, input: object = {}) {
  const { schedule } = await api.createSchedule({ ...northClub, orgId: "acme", ...input })
  return schedule.id
}

/** An hour's lesson at the North Club with someone who works from nine to five. */
async function openLesson({
  location = {},
  settings = {},
  options = {},
  hours = weekdays,
  timeZone = "Europe/London"
}: {
  location?: object
  settings?: object
  options?: Options
  hours?: WeeklyHours
  timeZone?: string
} = {}) {
  const test = setup(options) as TestApp
  await giveHours(test, ["maya"], hours, timeZone)
  const scheduleId = await openLocation(test, location)
  const eventTypeId = await openTeam(test, hostedBy("maya"), { scheduleId, ...settings })
  return {
    test,
    maya: test.as("maya"),
    scheduleId,
    eventTypeId,
    /** The starts that are open, as text such as `05 10:00`. */
    open: async (from = "2027-01-05T00:00", to = "2027-01-06T00:00", more: object = {}, as: object = guest) =>
      (await test.api.getAvailability({ eventTypeId, from: at(from), to: at(to), ...more }, as)).slots.map(
        ({ startTime }) => startTime.toISOString().slice(8, 16).replace("T", " ")
      ),
    book: async (time: string, more: object = {}, as: object = guest) =>
      test.api.book({ eventTypeId, startTime: at(time), name: "Sam Reyes", email: "sam@client.test", ...more }, as)
  }
}

describe("the hours of a location", () => {
  it("belong to an organization and to nobody in it", async () => {
    const test = setup(adminsManage)
    const { schedule } = await test.api.createSchedule(northClub, test.as("ada"))
    expect(schedule).toMatchObject({ userId: null, orgId: "acme", isDefault: false, maxPerDay: null, overrides: [] })
    const about = { scheduleId: schedule.id }
    expect(await test.api.getSchedule(about, test.as("ada"))).toEqual({ schedule, canManage: true })
    const closed = [{ from: "2027-12-24", to: "2027-12-26", hours: [], note: "Christmas" }]
    await test.api.updateSchedule({ ...about, overrides: closed }, test.as("ada"))
    await test.api.deleteSchedule(about, test.as("ada"))
    expect(await test.sent()).toMatchObject([
      { type: "schedule.created", data: { schedule: { id: schedule.id, userId: null, orgId: "acme" } } },
      { type: "schedule.updated", data: { schedule: { overrides: closed }, changed: ["overrides"] } },
      { type: "schedule.removed", data: { scheduleId: schedule.id, userId: null, orgId: "acme" } }
    ])
    // A person's are in no organization, since they count in all of theirs.
    const own = await test.api.createSchedule({ ...northClub, userId: "maya", isDefault: true }, test.as("ada"))
    expect(own.schedule).toMatchObject({ userId: "maya", orgId: null, isDefault: true })
    expect((await test.api.listSchedules({ userId: "maya" }, test.as("ada"))).schedules).toHaveLength(1)
  })

  it("are for the app's own server, until the app says who else sees and sets them", async () => {
    const usual = setup()
    const scheduleId = await openLocation(usual)
    expect(await refusal(usual.api.createSchedule(northClub, usual.as("ada")))).toBe("FORBIDDEN")
    expect(await refusal(usual.api.createSchedule(northClub, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(usual.api.getSchedule({ scheduleId }, usual.as("ada")))).toBe("NOT_FOUND")
    expect(await refusal(usual.api.getSchedule({ scheduleId }, guest))).toBe("UNAUTHENTICATED")
    expect((await usual.api.getSchedule({ scheduleId })).canManage).toBe(true)

    const asked: unknown[] = []
    const ruled = setup({
      canViewSchedules: ({ userId }) => userId === null,
      canManageSchedules: ({ actor, userId, scheduleId: id }) => {
        asked.push([actor.userId, userId, id])
        return actor.roles.includes("admin")
      }
    })
    const { schedule } = await ruled.api.createSchedule(northClub, ruled.as("ada"))
    const about = { scheduleId: schedule.id }
    expect((await ruled.api.getSchedule(about, ruled.as("theo"))).canManage).toBe(false)
    expect(await refusal(ruled.api.updateSchedule({ ...about, name: "Mine" }, ruled.as("theo")))).toBe("FORBIDDEN")
    expect(asked).toEqual([
      ["ada", null, null],
      ["theo", null, schedule.id],
      ["theo", null, schedule.id]
    ])
    // Another organization's admin never sees it, whatever the rule says.
    expect(await refusal(ruled.api.getSchedule(about, ruled.as("gus")))).toBe("NOT_FOUND")
    expect(await refusal(ruled.api.deleteSchedule(about, ruled.as("gus")))).toBe("NOT_FOUND")
    expect(asked).toHaveLength(3)
  })

  it("are listed at once, for the organization someone is in", async () => {
    const test = setup({
      canViewSchedules: ({ actor, userId }) => userId === null || userId === actor.userId,
      canManageSchedules: ({ actor }) => actor.roles.includes("admin")
    })
    const north = await openLocation(test)
    const south = await openLocation(test, { name: "South Club" })
    await openLocation(test, { name: "Their Club", orgId: "globex" })
    await openLocation(test, { name: "Nobody's Club", orgId: null })
    await giveHours(test, ["maya"], weekdays)
    const list = async (input: ListSchedulesInput, as?: object) => {
      const { schedules, canManage } = await test.api.listSchedules(input, as)
      // The clock stands still, so they were all made at once and come in any order.
      return { names: schedules.map(({ name }) => name).sort(), canManage }
    }
    const { schedules } = await test.api.listSchedules({ userId: null }, test.as("theo"))
    expect(schedules.map(({ id }) => id).sort()).toEqual([north, south].sort())
    expect(await list({ userId: null }, test.as("theo"))).toEqual({
      names: ["North Club", "South Club"],
      canManage: false
    })
    expect(await list({ userId: null }, test.as("ada"))).toMatchObject({ canManage: true })
    expect(await list({ userId: null }, test.as("gus"))).toMatchObject({ names: ["Their Club"] })
    // The app's own server says which organization, or gets those of none.
    expect(await list({ userId: null, orgId: "acme" })).toEqual({
      names: ["North Club", "South Club"],
      canManage: true
    })
    expect(await list({ userId: null })).toMatchObject({ names: ["Nobody's Club"] })
    expect(await refusal(test.api.listSchedules({ userId: null, orgId: "acme" }, test.as("ada")))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.listSchedules({ userId: "maya", orgId: "acme" } as never))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.listSchedules({}))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.listSchedules({ userId: null }, guest))).toBe("UNAUTHENTICATED")
    const usual = setup()
    expect(await refusal(usual.api.listSchedules({ userId: null }, usual.as("ada")))).toBe("FORBIDDEN")
  })

  it("say who may name the organization, and leave out what's about a person", async () => {
    const test = setup(adminsManage)
    const create = async (input: object, as?: object) =>
      test.api
        .createSchedule({ ...northClub, ...input } as CreateScheduleInput, as)
        .then(({ schedule }) => schedule.orgId)
        .catch(({ code, issues }: { code: string; issues: { path: string[] }[] }) => [code, issues[0]?.path])
    expect(await create({ orgId: "globex" })).toBe("globex")
    expect(await create({})).toBe(null)
    expect(await create({ orgId: "acme" }, test.as("ada"))).toEqual(["INVALID_INPUT", ["orgId"]])
    expect(await create({ isDefault: true })).toEqual(["INVALID_INPUT", ["isDefault"]])
    expect(await create({ maxPerDay: 3 })).toEqual(["INVALID_INPUT", ["maxPerDay"]])
    // What says nothing is no reason to refuse it.
    expect(await create({ isDefault: false, maxPerDay: null, orgId: "acme" })).toBe("acme")
    expect(await create({ userId: "maya" })).toEqual(["INVALID_INPUT", ["isDefault"]])
    expect(await create({ userId: undefined }, test.as("ada"))).toEqual(["INVALID_INPUT", ["isDefault"]])
    expect(await create({ userId: "maya", isDefault: true, orgId: "acme" })).toEqual(["INVALID_INPUT", ["orgId"]])
    expect(await create({ userId: undefined, isDefault: true })).toEqual(["INVALID_INPUT", ["userId"]])
    const scheduleId = await openLocation(test)
    expect(await refusal(test.api.updateSchedule({ scheduleId, isDefault: true }))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.updateSchedule({ scheduleId, maxPerDay: 1 }))).toBe("INVALID_INPUT")
    await test.api.updateSchedule({ scheduleId, isDefault: false, maxPerDay: null, name: "South Club" })
    expect((await test.api.getSchedule({ scheduleId })).schedule).toMatchObject({
      name: "South Club",
      isDefault: false
    })
  })

  it("can be changed by a hook, which gets them as they are", async () => {
    const seen: unknown[] = []
    const test = setup({
      hooks: {
        before: {
          createSchedule: ({ input }) => {
            expectTypeOf(input.userId).toEqualTypeOf<string | null | undefined>()
            return { ...input, name: `${input.name} (new)` }
          },
          updateSchedule: ({ input, schedule }) => {
            seen.push([schedule.userId, schedule.orgId])
            return input
          }
        }
      }
    })
    const scheduleId = await openLocation(test)
    await test.api.updateSchedule({ scheduleId, timeZone: "Europe/Paris" })
    expect((await test.api.getSchedule({ scheduleId })).schedule).toMatchObject({
      name: "North Club (new)",
      timeZone: "Europe/Paris"
    })
    expect(seen).toEqual([[null, "acme"]])
  })
})

describe("an event type at a location", () => {
  it("is open when its host and the location both are", async () => {
    const { test, scheduleId, open, book } = await openLesson()
    expect(await open()).toEqual(["05 10:00", "05 11:00"])
    expect(await refusal(book("2027-01-05T09:00"))).toBe("TAKEN")
    expect(await refusal(book("2027-01-05T11:30"))).toBe("TAKEN")
    expect((await book("2027-01-05T10:00")).booking.status).toBe("confirmed")
    expect(await open()).toEqual(["05 11:00"])
    // A new day off counts at once, and what's booked stays.
    await test.api.updateSchedule({ scheduleId, overrides: [{ date: "2027-01-05", hours: [], note: "Snow" }] })
    expect(await open()).toEqual([])
    expect((await test.api.listEvents({}, test.as("maya"))).events).toHaveLength(1)
  })

  it("counts its slots from the start of the time they share", async () => {
    const { open } = await openLesson({ location: { hours: everyDay(["10:20", "12:30"], ["14:10", "20:00"]) } })
    expect(await open()).toEqual(["05 10:20", "05 11:20", "05 14:10", "05 15:10"])
    const narrow = await openLesson({
      location: { hours: everyDay(["10:20", "12:30"]) },
      settings: { hours: everyDay(["10:30", "13:00"]) }
    })
    expect(await narrow.open()).toEqual(["05 10:30", "05 11:30"])
  })

  it("keeps the seats of what's booked open on a day the location closes, as when its host is off", async () => {
    const { test, scheduleId, open, book } = await openLesson({ settings: { capacity: 3 } })
    const { events } = await book("2027-01-05T10:00")
    await test.api.updateSchedule({ scheduleId, overrides: [{ date: "2027-01-05", hours: [] }] })
    expect(await open()).toEqual(["05 10:00"])
    const joined = await book("2027-01-05T10:00", { name: "Eve", email: "eve@client.test" })
    expect(joined.events[0]?.id).toBe(events[0]?.id)
    expect(await refusal(book("2027-01-05T11:00", { name: "Eve", email: "eve@client.test" }))).toBe("TAKEN")
  })

  it("goes by the location's own clock", async () => {
    // Ten to noon in New York is three to five in London, where the host's day ends then.
    const { open, book } = await openLesson({ location: { timeZone: "America/New_York" } })
    expect(await open()).toEqual(["05 15:00", "05 16:00"])
    expect(await refusal(book("2027-01-05T10:00"))).toBe("TAKEN")
    // New York changes its clocks two weeks before London does.
    expect(await open("2027-03-01T00:00", "2027-03-02T00:00")).toEqual(["01 15:00", "01 16:00"])
  })

  it("shows the same slots whichever days someone asks about, when all of them are open day and night", async () => {
    const { open } = await openLesson({
      hours: allDay,
      timeZone: "Pacific/Kiritimati",
      location: { hours: allDay, timeZone: "Pacific/Pago_Pago" },
      settings: { durationMinutes: 50 }
    })
    const week = await open("2027-01-06T00:00", "2027-01-10T00:00")
    expect(week.length).toBeGreaterThan(100)
    for (const day of ["06", "07", "08", "09"]) {
      const next = String(Number(day) + 1).padStart(2, "0")
      expect(await open(`2027-01-${day}T00:00`, `2027-01-${next}T00:00`)).toEqual(
        week.filter((start) => start.startsWith(day))
      )
    }
  })

  it("holds for each host of a team, and for everyone together", async () => {
    const test = setup() as TestApp
    await giveHours(test, ["maya"], everyDay(["09:00", "11:00"]))
    await giveHours(test, ["theo"], everyDay(["10:30", "13:00"]))
    const scheduleId = await openLocation(test)
    const times = async (settings: object) => {
      const eventTypeId = await openTeam(test, hostedBy("maya", "theo"), {
        scheduleId,
        durationMinutes: 30,
        ...settings
      })
      const asked = { eventTypeId, from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }
      return (await test.api.getAvailability(asked, guest)).slots.map(({ startTime }) =>
        startTime.toISOString().slice(11, 16)
      )
    }
    expect(await times({})).toEqual(["10:00", "10:30", "11:00", "11:30"])
    expect(await times({ availabilityMethod: "collective" })).toEqual(["10:30"])
  })

  it("lets a host book outside those hours, and says nothing is in the way", async () => {
    const { maya, book } = await openLesson()
    const late = { person: { name: "Sam", email: "sam@client.test" }, name: undefined, email: undefined }
    expect(await refusal(book("2027-01-05T15:00", late, maya))).toBe("TAKEN")
    const { booking, overlaps } = await book("2027-01-05T15:00", { ...late, allowConflicts: true }, maya)
    expect([booking.status, overlaps]).toEqual(["confirmed", []])
  })

  it("keeps a booking that moves inside the hours of where it is now", async () => {
    const { test, maya, eventTypeId, open, book } = await openLesson()
    const { booking, events, key } = await book("2027-01-05T10:00")
    const about = { bookingId: booking.id, key: key!, eventId: events[0]!.id }
    const move = async (time: string, more: object = {}, as: object = guest) =>
      test.api.rescheduleBooking({ ...about, startTime: at(time), ...more }, as)
    const { bookingId } = about
    expect(await open(undefined, undefined, { bookingId, key })).toEqual(["05 10:00", "05 11:00"])
    expect(await refusal(move("2027-01-05T09:00"))).toBe("TAKEN")
    await move("2027-01-05T11:00")
    // The lessons move to a building that opens in the afternoon.
    const scheduleId = await openLocation(test, { hours: everyDay(["14:00", "15:30"]) })
    await test.api.updateEventType({ eventTypeId, scheduleId }, test.as("ada"))
    expect(await open(undefined, undefined, { bookingId, key })).toEqual(["05 14:00"])
    expect(await refusal(move("2027-01-05T10:00"))).toBe("TAKEN")
    await move("2027-01-05T14:00")
    await move("2027-01-05T09:00", { allowConflicts: true, key: undefined }, maya)
  })

  it("says which dates of an appointment that repeats the location is closed on", async () => {
    const { open, book } = await openLesson({
      location: { overrides: [{ date: "2027-01-12", hours: [] }] },
      settings: { recurrence: "FREQ=WEEKLY", maxOccurrences: 10 }
    })
    expect(await open()).toEqual(["05 10:00", "05 11:00"])
    const three = { recurrenceCount: 3 }
    const refused = await book("2027-01-05T10:00", three).catch((error: { code: string; issues: unknown }) => error)
    expect(refused).toMatchObject({ code: "TAKEN", issues: [{ path: ["2027-01-12T10:00:00.000Z"] }] })
    expect((await book("2027-01-19T10:00", three)).events).toHaveLength(3)
    const { events } = await book("2027-01-05T11:00", { ...three, skipTaken: true })
    expect(events.map(({ startTime }) => startTime.toISOString().slice(0, 10))).toEqual(["2027-01-05", "2027-01-19"])
  })

  it("takes only the hours of a location in its own organization", async () => {
    const test = setup({ canManage: () => true }) as TestApp
    await giveHours(test, ["maya"])
    const mayas = (await test.api.listSchedules({}, test.as("maya"))).schedules[0]!.id
    const elsewhere = await openLocation(test, { orgId: "globex" })
    const nowhere = await openLocation(test, { orgId: null })
    const scheduleId = await openLocation(test)
    const create = async (id: string) =>
      test.api
        .createEventType({ title: "Lesson", scheduleId: id }, test.as("maya"))
        .then(({ eventType }) => eventType)
        .catch(({ code, issues }: { code: string; issues: { path: string[] }[] }) => [code, issues[0]?.path])
    for (const id of [mayas, elsewhere, nowhere, "gone"]) {
      expect(await create(id)).toEqual(["INVALID_INPUT", ["scheduleId"]])
    }
    // A host has hours of their own.
    const hosts = [{ userId: "maya", scheduleId }]
    expect(await refusal(test.api.createEventType({ title: "Lesson", hosts }, test.as("maya")))).toBe("INVALID_INPUT")
    const { id: eventTypeId } = (await create(scheduleId)) as { id: string }
    const update = async (input: object) => test.api.updateEventType({ eventTypeId, ...input }, test.as("maya"))
    expect(await refusal(update({ scheduleId: elsewhere }))).toBe("INVALID_INPUT")
    await test.forget()
    expect((await update({ scheduleId: null })).eventType.scheduleId).toBeNull()
    expect((await update({ scheduleId })).eventType.scheduleId).toBe(scheduleId)
    await update({ scheduleId, title: "Lesson" })
    expect((await test.sent("eventType.updated")).map(({ data }) => (data as { changed: string[] }).changed)).toEqual([
      ["scheduleId"],
      ["scheduleId"]
    ])
  })

  it("tells only its hosts and managers which hours those are", async () => {
    const { test, maya, eventTypeId, scheduleId } = await openLesson()
    const see = async (as: object) => (await test.api.getEventType({ eventTypeId }, as)).eventType.scheduleId
    expect(await Promise.all([see(maya), see(test.as("ada")), see(test.as("theo")), see(guest)])).toEqual([
      scheduleId,
      scheduleId,
      null,
      null
    ])
    expect((await test.api.listEventTypes({ orgId: "acme" }, guest)).eventTypes[0]?.scheduleId).toBeNull()
  })

  it("can be moved to another location by a hook", async () => {
    const homes = new Map<string, string>()
    const test = setup({
      hooks: {
        before: {
          createEventType: ({ input }) => ({ ...input, scheduleId: homes.get("north") }),
          updateEventType: ({ input }) => ({ ...input, scheduleId: homes.get("south") })
        }
      }
    }) as TestApp
    await giveHours(test, ["maya"])
    homes.set("north", await openLocation(test))
    homes.set("south", await openLocation(test, { name: "South Club" }))
    const { eventType } = await test.api.createEventType({ title: "Lesson" }, test.as("maya"))
    expect(eventType.scheduleId).toBe(homes.get("north"))
    const input = { eventTypeId: eventType.id, scheduleId: homes.get("north")! }
    const updated = await test.api.updateEventType(input, test.as("maya"))
    expect(updated.eventType.scheduleId).toBe(homes.get("south"))
  })

  it("takes few queries for a year of dates, and for a move", async () => {
    const yearly = { recurrence: "FREQ=WEEKLY", maxOccurrences: 52, availableDaysInFuture: 400 }
    const { test, book } = await openLesson({ settings: yearly })
    const counted = limitQueries(test.database)
    const year = await counted(async () => book("2027-01-05T10:00", { recurrenceCount: 52 }))
    expect(year.result.events).toHaveLength(52)
    const { booking, events, key } = year.result
    const move = { bookingId: booking.id, eventId: events[30]!.id, key: key!, startTime: at("2027-08-03T10:00") }
    const moved = await counted(async () => test.api.rescheduleBooking(move, guest))
    expect(Math.max(year.queries, moved.queries)).toBeLessThanOrEqual(30)
    expect(test.errors).toEqual([])
  })

  it("finds the times at two locations in one call", async () => {
    const { test, eventTypeId } = await openLesson()
    const south = await openLocation(test, { hours: everyDay(["13:00", "14:00"]) })
    const other = await openTeam(test, hostedBy("maya"), { scheduleId: south })
    const counted = limitQueries(test.database)
    const asked = { eventTypeId: [eventTypeId, other], from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }
    const { result, queries } = await counted(async () => test.api.getAvailability(asked, guest))
    expect(result.slots.map((slot) => [slot.eventTypeId, slot.startTime.getUTCHours()])).toEqual([
      [eventTypeId, 10],
      [eventTypeId, 11],
      [other, 13]
    ])
    expect(queries).toBeLessThan(10)
  })
})

describe("deleting hours that something uses", () => {
  it("is refused for a location's while an event type goes by them", async () => {
    const { test, eventTypeId, scheduleId } = await openLesson()
    expect(await refusal(test.api.deleteSchedule({ scheduleId }))).toBe("CONFLICT")
    await test.api.updateEventType({ eventTypeId, isArchived: true }, test.as("ada"))
    expect(await refusal(test.api.deleteSchedule({ scheduleId }))).toBe("CONFLICT")
    await test.api.updateEventType({ eventTypeId, scheduleId: null }, test.as("ada"))
    await test.api.deleteSchedule({ scheduleId })
    expect(await refusal(test.api.getSchedule({ scheduleId }))).toBe("NOT_FOUND")
  })

  it("never leaves an event type without the hours it was given at that moment", async () => {
    const { test, before } = setupMeanwhile()
    await giveHours(test, ["maya"])
    const eventTypeId = await openTeam(test, hostedBy("maya"))
    const scheduleId = await openLocation(test)
    before("deleteMany", async () => test.api.updateEventType({ eventTypeId, scheduleId }, test.as("ada")))
    expect(await refusal(test.api.deleteSchedule({ scheduleId }))).toBe("CONFLICT")
    expect((await test.api.getEventType({ eventTypeId })).eventType.scheduleId).toBe(scheduleId)
  })

  it("refuses an event type that names hours which were deleted at that moment", async () => {
    const { test, before } = setupMeanwhile()
    await giveHours(test, ["maya"])
    const maya = test.as("maya")
    const spare = async () =>
      (await test.api.createSchedule({ ...northClub, userId: "maya", isDefault: false })).schedule.id
    const eventTypeId = await openTeam(test, hostedBy("maya"))
    const ofHost = (scheduleId: string) => ({ hosts: [{ userId: "maya", scheduleId }] })
    const ofLocation = (scheduleId: string) => ({ scheduleId })
    for (const [make, inputOf] of [
      [spare, ofHost],
      [async () => openLocation(test), ofLocation]
    ] as const) {
      const create = async (scheduleId: string) =>
        test.api.createEventType({ title: "Lesson", ...inputOf(scheduleId) }, maya)
      const update = async (scheduleId: string) =>
        test.api.updateEventType({ eventTypeId, ...inputOf(scheduleId) }, maya)
      for (const call of [create, update]) {
        const scheduleId = await make()
        before("batch", async () => test.api.deleteSchedule({ scheduleId }))
        expect(await refusal(call(scheduleId))).toBe("INVALID_INPUT")
      }
    }
    expect((await test.api.listEventTypes({}, maya)).eventTypes).toHaveLength(1)
  })

  it("happens for all of an organization's when it's removed", async () => {
    const { test } = await openLesson()
    for (let count = 0; count < 25; count += 1) {
      await openLocation(test, { name: `Club ${count}` })
    }
    const other = await openLocation(test, { orgId: "globex" })
    for (let done = false; !done;) {
      ;({ done } = await test.api.removeOrganization({ orgId: "acme" }))
    }
    const left = await test.rows("scheduling.schedule")
    // Someone's own hours stay, since they count in every organization they're in.
    expect(left).toHaveLength(2)
    expect(left.map(({ id }) => id)).toContain(other)
  })
})
