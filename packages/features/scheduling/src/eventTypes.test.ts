import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { z } from "zod"
import { at, guest, openForBooking, refusal, setup, stopTheClock, visit, weekdays } from "../test/app.js"

stopTheClock()

describe("event types", () => {
  it("fills in what's left out, from the app's defaults and then the usual ones", async () => {
    const test = setup({ defaults: { eventType: { durationMinutes: 45, bufferAfter: 10 } } })
    const { eventType } = await test.api.createEventType({ title: " Lesson " }, test.as("maya"))
    expect(eventType).toMatchObject({
      title: "Lesson",
      orgId: "acme",
      durationMinutes: 45,
      bufferAfter: 10,
      minimumBookingNotice: 60,
      availableDaysInFuture: 60,
      isPublic: false,
      isArchived: false,
      hosts: [{ userId: "maya", scheduleId: null }],
      metadata: null
    })
    expect(await test.sent("eventType.created")).toMatchObject([{ data: { eventType: { id: eventType.id } } }])
  })

  it("tells its app when a default can't be used", () => {
    expect(() => setup({ defaults: { eventType: { durationMinutes: 0 } } })).toThrow("`eventType.durationMinutes`")
    expect(() => setup({ limits: { daysPerSearch: 0 } })).toThrow("`daysPerSearch`")
  })

  it("lets someone make one for themselves, and a manager for anyone in the organization", async () => {
    const test = setup()
    const create = async (userId: string, hostId: string) =>
      test.api.createEventType({ title: "Lesson", hosts: [{ userId: hostId }] }, test.as(userId))
    expect((await create("theo", "theo")).eventType.hosts[0]?.userId).toBe("theo")
    expect((await create("ada", "theo")).eventType.hosts[0]?.userId).toBe("theo")
    expect(await refusal(create("theo", "maya"))).toBe("FORBIDDEN")
    expect(await refusal(create("ada", "sam"))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.createEventType({ title: "Lesson" }, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(test.api.createEventType({ title: "Lesson" }, test.as("anon")))).toBe("FORBIDDEN")
    expect(await refusal(test.api.createEventType({ title: "Lesson", orgId: "globex" }, test.as("maya")))).toBe(
      "INVALID_INPUT"
    )
    const byApp = await test.api.createEventType({ title: "Lesson", orgId: "acme", hosts: [{ userId: "maya" }] })
    expect(byApp.eventType.orgId).toBe("acme")
  })

  it("changes what's sent and leaves the rest, and tells the app what changed", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { location: "Room 2" })
    await test.forget()
    const { eventType, viewer } = await test.api.updateEventType(
      { eventTypeId, title: "Long call", durationMinutes: 60 },
      test.as("maya")
    )
    expect(eventType).toMatchObject({ title: "Long call", durationMinutes: 60, location: "Room 2" })
    expect(viewer).toMatchObject({ role: "host", canManage: true, canBook: true })
    expect((await test.sent("eventType.updated"))[0]?.data).toMatchObject({ changed: ["title", "durationMinutes"] })
    await test.forget()
    await test.api.updateEventType({ eventTypeId, title: "Long call" }, test.as("maya"))
    expect(await test.sent()).toEqual([])
    expect(await refusal(test.api.updateEventType({ eventTypeId, title: "Mine" }, test.as("theo")))).toBe("FORBIDDEN")
    const signUp = { opensAt: at("2027-02-01T00:00"), closesAt: at("2027-01-01T00:00") }
    expect(await refusal(test.api.updateEventType({ eventTypeId, ...signUp }, test.as("maya")))).toBe("INVALID_INPUT")
  })

  it("hands one to another host, by a manager", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const give = async (userId: string) =>
      test.api.updateEventType({ eventTypeId, hosts: [{ userId: "theo" }] }, test.as(userId))
    expect(await refusal(give("maya"))).toBe("FORBIDDEN")
    expect((await give("ada")).eventType.hosts).toMatchObject([{ userId: "theo", name: "Theo Park" }])
    expect(await refusal(test.api.updateEventType({ eventTypeId, title: "Mine" }, test.as("maya")))).toBe("FORBIDDEN")
  })

  it("shows visitors the public ones, without the room or anyone's address", async () => {
    const test = setup()
    const open = await openForBooking(test, { location: "Room 2" })
    await openForBooking(test, { title: "Inside", isPublic: false })
    const forVisitor = await test.api.listEventTypes({ orgId: "acme" }, guest)
    expect(forVisitor).toMatchObject({
      eventTypes: [{ id: open.id, location: null, hosts: [{ name: "Maya Chen", email: null, timeZone: null }] }],
      canCreate: false,
      cursor: null
    })
    expect(forVisitor.eventTypes).toHaveLength(1)
    const forColleague = await test.api.listEventTypes({}, test.as("theo"))
    expect(forColleague.canCreate).toBe(true)
    expect(forColleague.eventTypes.map(({ title }) => title).sort()).toEqual(["Inside", "Intro call"])
    expect((await test.api.listEventTypes({}, test.as("gus"))).eventTypes).toEqual([])
    expect((await test.api.getEventType({ eventTypeId: open.id }, guest)).viewer).toMatchObject({
      canBook: true,
      role: null
    })
  })

  it("shows visitors where it is when that's public, or by the app's default", async () => {
    const test = setup({ defaults: { eventType: { isLocationPublic: true } } })
    const [open, hidden] = [
      await openForBooking(test, { location: "Room 2" }),
      await openForBooking(test, { location: "Room 3", isLocationPublic: false })
    ]
    const { eventTypes } = await test.api.listEventTypes({ orgId: "acme" }, guest)
    expect(new Map(eventTypes.map(({ id, location }) => [id, location]))).toEqual(
      new Map([
        [open.id, "Room 2"],
        [hidden.id, null]
      ])
    )
  })

  it("goes by the app's rule for the private ones, and by a link", async () => {
    const test = setup({
      metadata: { eventType: z.object({ level: z.enum(["beginner", "advanced"]) }) },
      canView: ({ actor }) => (actor?.roles.includes("desk") ? { metadata: { level: "beginner" } } : false)
    })
    const create = async (level: "beginner" | "advanced") =>
      (await test.api.createEventType({ title: level, metadata: { level } }, test.as("maya"))).eventType
    const [beginner, advanced] = [await create("beginner"), await create("advanced")]
    expectTypeOf(beginner.metadata).toEqualTypeOf<{ level: "beginner" | "advanced" }>()
    const seen = async (userId: string) =>
      (await test.api.listEventTypes({}, test.as(userId))).eventTypes.map(({ title }) => title).sort()
    expect(await seen("priya")).toEqual(["beginner"])
    expect(await seen("theo")).toEqual([])
    expect(await seen("maya")).toEqual(["advanced", "beginner"])
    const open = async (eventTypeId: string, options: Parameters<typeof test.api.getEventType>[1]) =>
      test.api.getEventType({ eventTypeId }, options)
    expect(await refusal(open(advanced.id, test.as("priya")))).toBe("NOT_FOUND")
    const link = { request: visit([{ subjectType: "scheduling.eventType", subjectId: advanced.id }]) }
    expect((await open(advanced.id, link)).viewer.canBook).toBe(false)
    expect(await refusal(open(beginner.id, link))).toBe("UNAUTHENTICATED")
  })

  it("lists archived ones apart, and pages through many", async () => {
    const test = setup()
    const ids = []
    for (const title of ["One", "Two", "Three"]) {
      ids.push((await openForBooking(test, { title })).id)
    }
    await test.api.updateEventType({ eventTypeId: ids[1]!, isArchived: true }, test.as("maya"))
    const list = async (input: object) => test.api.listEventTypes(input, test.as("maya"))
    expect((await list({ isArchived: true })).eventTypes.map(({ id }) => id)).toEqual([ids[1]])
    const first = await list({ limit: 1 })
    const second = await list({ limit: 1, cursor: first.cursor })
    expect([...first.eventTypes, ...second.eventTypes].map(({ id }) => id).sort()).toEqual([ids[0], ids[2]].sort())
    expect(second.cursor).toBeNull()
  })
})

describe("schedules", () => {
  const hours = { name: "Evenings", timeZone: "Europe/London", hours: weekdays, isDefault: false } as const

  it("keeps one default for each person", async () => {
    const test = setup()
    const create = async (isDefault: boolean) =>
      (await test.api.createSchedule({ ...hours, isDefault }, test.as("maya"))).schedule
    const [first, second] = [await create(true), await create(false)]
    const list = async () => (await test.api.listSchedules({}, test.as("maya"))).schedules
    expect((await list()).map(({ id, isDefault }) => [id, isDefault])).toEqual([
      [first.id, true],
      [second.id, false]
    ])
    await test.api.updateSchedule({ scheduleId: second.id, isDefault: true }, test.as("maya"))
    expect((await list()).map(({ id, isDefault }) => [id, isDefault])).toEqual([
      [second.id, true],
      [first.id, false]
    ])
    expect(await refusal(test.api.deleteSchedule({ scheduleId: second.id }, test.as("maya")))).toBe("CONFLICT")
    await test.api.deleteSchedule({ scheduleId: first.id }, test.as("maya"))
    expect(await list()).toHaveLength(1)
    expect((await test.sent()).map(({ type }) => type)).toEqual([
      "schedule.created",
      "schedule.created",
      "schedule.updated",
      "schedule.removed"
    ])
  })

  it("is for that person only, unless the app says", async () => {
    const usual = setup()
    const { schedule } = await usual.api.createSchedule(hours, usual.as("maya"))
    const about = { scheduleId: schedule.id }
    expect(await refusal(usual.api.getSchedule(about, usual.as("ada")))).toBe("NOT_FOUND")
    expect(await refusal(usual.api.listSchedules({ userId: "maya" }, usual.as("ada")))).toBe("FORBIDDEN")
    expect(await refusal(usual.api.listSchedules({}, guest))).toBe("UNAUTHENTICATED")
    const ruled = setup({
      canViewSchedules: ({ actor }) => actor.orgId === "acme",
      canManageSchedules: ({ actor, userId }) => actor.userId === userId || actor.roles.includes("admin")
    })
    const byAdmin = await ruled.api.createSchedule({ ...hours, userId: "maya" }, ruled.as("ada"))
    const mayas = { scheduleId: byAdmin.schedule.id }
    expect((await ruled.api.getSchedule(mayas, ruled.as("theo"))).canManage).toBe(false)
    expect(await refusal(ruled.api.updateSchedule({ ...mayas, name: "Mine" }, ruled.as("theo")))).toBe("FORBIDDEN")
    // An admin of another organization.
    expect(await refusal(ruled.api.getSchedule(mayas, ruled.as("gus")))).toBe("NOT_FOUND")
  })

  it("refuses hours that can't be", async () => {
    const test = setup({ limits: { rangesPerDay: 2, overridesPerSchedule: 1 } })
    const create = async (input: object) => refusal(test.api.createSchedule({ ...hours, ...input }, test.as("maya")))
    const invalid = [
      { timeZone: "Mars/Olympus" },
      { hours: { MO: [["9:00", "12:00"]] } },
      { hours: { MO: [["12:00", "09:00"]] } },
      {
        hours: {
          MO: [
            ["09:00", "12:00"],
            ["11:00", "13:00"]
          ]
        }
      },
      {
        hours: {
          MO: [
            ["09:00", "10:00"],
            ["11:00", "12:00"],
            ["13:00", "14:00"]
          ]
        }
      },
      { overrides: [{ date: "2027-02-30", hours: [] }] },
      { overrides: [{ from: "2027-02-10", to: "2027-02-01", hours: [] }] },
      {
        overrides: [
          { date: "2027-02-01", hours: [] },
          { date: "2027-02-02", hours: [] }
        ]
      }
    ]
    for (const input of invalid) {
      expect(await create(input)).toBe("INVALID_INPUT")
    }
  })
})
