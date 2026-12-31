import { isSqlite } from "@better-apps/testing/database"
import type { Actor } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import {
  at,
  guest,
  limitQueries,
  openForBooking,
  refusal,
  setup,
  stopTheClock,
  plansOf,
  visitor,
  weekdays
} from "../test/app.js"
import type { TestApp } from "../test/app.js"

stopTheClock()

const tuesday = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }

/** The times that are open, such as `10:30`, in UTC. */
async function times(
  { api }: Pick<TestApp, "api">,
  eventTypeId: string,
  { from, to }: { from: Date; to: Date } = tuesday,
  extra: object = {}
): Promise<string[]> {
  const { slots } = await api.getAvailability({ eventTypeId, from, to, ...extra }, guest)
  return slots.map(({ startTime }) => startTime.toISOString().slice(11, 16))
}

const nineToTwelve = { TU: [["09:00", "12:00"]] } as const

describe("getAvailability", () => {
  it("lists the slots in a host's hours, without what's taken", async () => {
    const test = setup()
    const { id } = await openForBooking(test, {}, { hours: nineToTwelve })
    expect(await times(test, id)).toEqual(["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"])
    await test.api.book({ eventTypeId: id, startTime: at("2027-01-05T10:00"), ...visitor }, guest)
    expect(await times(test, id)).toEqual(["09:00", "09:30", "10:30", "11:00", "11:30"])
  })

  it("goes by the host's own clock, also after the clocks change", async () => {
    const test = setup()
    const hours = { SU: [["01:00", "04:00"]], MO: [["09:00", "10:00"]] } as const
    const { id } = await openForBooking(test, { availableDaysInFuture: 200, durationMinutes: 60 }, { hours })
    // London's clocks go forward at 01:00 on 28 March 2027, so the first of those three hours isn't there.
    expect(await times(test, id, { from: at("2027-03-28T00:00"), to: at("2027-03-30T00:00") })).toEqual([
      "01:00",
      "02:00",
      "08:00"
    ])
  })

  it("leaves room for breaks, on both sides", async () => {
    const test = setup()
    const { id } = await openForBooking(
      test,
      { durationMinutes: 30, bufferBefore: 15, bufferAfter: 30 },
      { hours: nineToTwelve }
    )
    await test.api.book({ eventTypeId: id, startTime: at("2027-01-05T10:00"), ...visitor }, guest)
    expect(await times(test, id)).toEqual(["11:30"])
  })

  it("starts slots at the interval, and ends the last one inside the hours", async () => {
    const test = setup()
    const { id } = await openForBooking(
      test,
      { durationMinutes: 45, intervalMinutes: 60 },
      { hours: { TU: [["09:00", "11:30"]] } }
    )
    expect(await times(test, id)).toEqual(["09:00", "10:00"])
  })

  it("only opens the event type's own hours, inside the host's", async () => {
    const test = setup()
    const { id } = await openForBooking(
      test,
      { durationMinutes: 60, hours: { TU: [["11:00", "14:00"]] } },
      { hours: nineToTwelve }
    )
    expect(await times(test, id)).toEqual(["11:00"])
  })

  it("holds visitors to the notice and to how far ahead it opens, and hosts to neither", async () => {
    const test = setup()
    const { id } = await openForBooking(test, {
      durationMinutes: 120,
      minimumBookingNotice: 26 * 60,
      availableDaysInFuture: 2
    })
    const week = { from: at("2027-01-04T00:00"), to: at("2027-01-09T00:00") }
    const open = await test.api.getAvailability({ eventTypeId: id, ...week }, guest)
    expect(open.slots.map(({ startTime }) => startTime.toISOString().slice(0, 16))).toEqual([
      "2027-01-05T11:00",
      "2027-01-05T13:00",
      "2027-01-05T15:00",
      "2027-01-06T09:00",
      "2027-01-06T11:00",
      "2027-01-06T13:00",
      "2027-01-06T15:00"
    ])
    const forHost = await test.api.getAvailability({ eventTypeId: id, ...week }, test.as("maya"))
    expect(forHost.slots).toHaveLength(20)
  })

  it("closes on days off, and has other hours on a date", async () => {
    const test = setup()
    const { id } = await openForBooking(test, { durationMinutes: 60 }, { hours: nineToTwelve })
    const { schedules } = await test.api.listSchedules({}, test.as("maya"))
    await test.api.updateSchedule(
      {
        scheduleId: schedules[0]!.id,
        overrides: [
          { date: "2027-01-05", hours: [["14:00", "16:00"]], note: "Late start" },
          { from: "2027-01-11", to: "2027-01-15", hours: [] }
        ]
      },
      test.as("maya")
    )
    expect(await times(test, id)).toEqual(["14:00", "15:00"])
    expect(await times(test, id, { from: at("2027-01-12T00:00"), to: at("2027-01-13T00:00") })).toEqual([])
    expect(await times(test, id, { from: at("2027-01-19T00:00"), to: at("2027-01-20T00:00") })).toHaveLength(3)
  })

  it("goes by the schedule an event type names, with the days off of the default one", async () => {
    const test = setup()
    await openForBooking(test)
    const { schedule } = await test.api.createSchedule(
      { name: "Evenings", timeZone: "Europe/London", hours: { TU: [["18:00", "20:00"]] }, isDefault: false },
      test.as("maya")
    )
    const { id } = await openForBooking(test, {
      durationMinutes: 60,
      hosts: [{ userId: "maya", scheduleId: schedule.id }]
    })
    expect(await times(test, id)).toEqual(["18:00", "19:00"])
    const [usual] = (await test.api.listSchedules({}, test.as("maya"))).schedules
    await test.api.updateSchedule(
      { scheduleId: usual!.id, overrides: [{ date: "2027-01-05", hours: [] }] },
      test.as("maya")
    )
    expect(await times(test, id)).toEqual([])
  })

  it("stops at the most of one kind in a day, and at the most of everything", async () => {
    const test = setup()
    const { id } = await openForBooking(test, { maxPerDay: 1 })
    const other = await openForBooking(test)
    await test.api.book({ eventTypeId: id, startTime: at("2027-01-05T10:00"), ...visitor }, guest)
    expect(await times(test, id)).toEqual([])
    expect(await times(test, id, { from: at("2027-01-06T00:00"), to: at("2027-01-07T00:00") })).toHaveLength(16)
    expect(await times(test, other.id)).toHaveLength(15)
    const [usual] = (await test.api.listSchedules({}, test.as("maya"))).schedules
    await test.api.updateSchedule({ scheduleId: usual!.id, maxPerDay: 1 }, test.as("maya"))
    expect(await times(test, other.id)).toEqual([])
    expect(
      await refusal(test.api.book({ eventTypeId: other.id, startTime: at("2027-01-05T14:00"), ...visitor }, guest))
    ).toBe("TAKEN")
  })

  it("leaves out when the app says someone is busy", async () => {
    const test = setup({
      getBusyTimes: ({ userIds }) =>
        userIds.map((userId) => ({ userId, startTime: at("2027-01-05T09:30"), endTime: "2027-01-05T11:15:00.000Z" }))
    })
    const { id } = await openForBooking(test, {}, { hours: nineToTwelve })
    expect(await times(test, id)).toEqual(["09:00", "11:30"])
  })

  it("shows several event types at once, the earliest first", async () => {
    const test = setup()
    const first = await openForBooking(test, { durationMinutes: 60 }, { hours: { TU: [["09:00", "11:00"]] } })
    const second = await openForBooking(
      test,
      { durationMinutes: 60 },
      { hostId: "theo", hours: { TU: [["10:00", "11:00"]] } }
    )
    const { slots } = await test.api.getAvailability({ eventTypeId: [first.id, second.id], ...tuesday }, guest)
    expect(slots.map(({ eventTypeId }) => eventTypeId)).toEqual([first.id, first.id, second.id])
  })

  it("sees something that started two weeks ago, and is open right after it", async () => {
    const test = setup()
    const hours = { MO: [["09:00", "12:00"]], TU: [["09:00", "12:00"]], WE: [["09:00", "12:00"]] } as const
    const { id } = await openForBooking(test, {}, { hours })
    const withBreak = await openForBooking(test, { bufferBefore: 24 * 60 })
    await test.api.createEvent(
      { title: "Tour", startTime: at("2027-01-05T10:00"), durationMinutes: 14 * 24 * 60 },
      test.as("maya")
    )
    const on = async (eventTypeId: string, day: number) =>
      times(test, eventTypeId, { from: at(`2027-01-${day}T00:00`), to: at(`2027-01-${day + 1}T00:00`) })
    expect(await times(test, id)).toEqual(["09:00", "09:30"])
    expect(await on(id, 18)).toEqual([])
    expect(await on(id, 19)).toEqual(["10:00", "10:30", "11:00", "11:30"])
    expect(await on(withBreak.id, 19)).toEqual([])
    expect((await on(withBreak.id, 20))[0]).toBe("10:00")
  })

  it("lets a booking move into its own time, and next to it", async () => {
    const test = setup()
    const { id } = await openForBooking(
      test,
      { durationMinutes: 60, intervalMinutes: 30 },
      { hours: { TU: [["09:00", "11:00"]] } }
    )
    const { booking, key } = await test.api.book(
      { eventTypeId: id, startTime: at("2027-01-05T09:00"), ...visitor },
      guest
    )
    expect(await times(test, id)).toEqual(["10:00"])
    const moving = { bookingId: booking.id, key: key ?? "" }
    expect(await times(test, id, tuesday, moving)).toEqual(["09:00", "09:30", "10:00"])
    // Also once nobody can book it any more.
    await test.api.updateEventType({ eventTypeId: id, isPublic: false, isArchived: true }, test.as("maya"))
    expect(await times(test, id, tuesday, moving)).toEqual(["09:00", "09:30", "10:00"])
    expect(await refusal(times(test, id))).toBe("UNAUTHENTICATED")
  })

  it("refuses too many days, too many event types, and someone who can't see it", async () => {
    const test = setup({ limits: { daysPerSearch: 7, eventTypesPerSearch: 1 } })
    const { id } = await openForBooking(test, { isPublic: false })
    const ask = async (input: object, as: { actor: Actor } | { request: Request } = guest) =>
      refusal(test.api.getAvailability({ eventTypeId: id, ...tuesday, ...input }, as))
    expect(await ask({ to: at("2027-01-20T00:00") })).toBe("INVALID_INPUT")
    expect(await ask({ eventTypeId: [id, "another"] })).toBe("INVALID_INPUT")
    expect(await ask({ to: tuesday.from })).toBe("INVALID_INPUT")
    expect(await ask({}, test.as("sam"))).toBe("NOT_FOUND")
    expect(await ask({ key: "x" })).toBe("INVALID_INPUT")
    expect(await ask({ hostId: "maya" }, test.as("theo"))).toBe("FORBIDDEN")
  })

  it("refuses a date too far away to work out, for a host too, and doesn't get stuck on it", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const [from, to] = ["9999-12-29T00:00:00Z", "9999-12-31T00:00:00Z"]
    const maya = test.as("maya")
    const person = { name: "Kim Lee" }
    expect(await refusal(test.api.getAvailability({ eventTypeId, from, to }, maya))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.getAvailability({ userIds: ["maya"], from, to }, maya))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.book({ eventTypeId, startTime: from, person }, maya))).toBe("INVALID_INPUT")
    expect(
      await refusal(
        test.api.createSchedule(
          {
            name: "Always",
            timeZone: "UTC",
            hours: {},
            isDefault: false,
            overrides: [{ from: "9999-12-01", to: "9999-12-31", hours: [] }]
          },
          maya
        )
      )
    ).toBe("INVALID_INPUT")
    // The furthest there is still works.
    const last = { eventTypeId, from: "9000-12-29T00:00:00Z", to: "9000-12-31T23:59:00Z" }
    expect((await test.api.getAvailability(last, maya)).slots).not.toEqual([])
  })

  it("reads as few rows for ten event types and a busy host as for one", async () => {
    const test = setup()
    const first = await openForBooking(test)
    const others = await Promise.all(Array.from({ length: 9 }, async () => openForBooking(test)))
    const counted = limitQueries(test.database)
    const ask = async (eventTypeId: string | string[]) =>
      counted(async () => test.api.getAvailability({ eventTypeId, ...tuesday }, guest))
    const one = await ask(first.id)
    const ten = await ask([first.id, ...others.map(({ id }) => id)])
    expect(ten.queries).toBe(one.queries)
    expect(one.queries).toBeLessThanOrEqual(7)
    expect(ten.result.slots).toHaveLength(one.result.slots.length * 10)
  })

  const isByIndex = (plan: string) => /USING (COVERING )?INDEX/.test(plan) && !plan.includes("SCAN")

  it.skipIf(!isSqlite)(
    "finds everything by an index, and only what's on around that time, so years of events don't slow it down",
    async () => {
      const test = setup()
      const { id: eventTypeId } = await openForBooking(test)
      const plans = await plansOf(test.database, async () => {
        await test.api.getAvailability({ eventTypeId, ...tuesday }, guest)
        await test.api.getAvailability({ userIds: ["maya", "theo"], ...tuesday }, test.as("maya"))
      })
      expect(plans.filter((plan) => !isByIndex(plan))).toEqual([])
      const people = plans.filter((plan) => plan.includes("btapSchedulingEventAttendee"))
      expect(people).toHaveLength(3)
      expect(people.filter((plan) => !plan.includes("startTime>? AND startTime<?"))).toEqual([])
    }
  )

  it.skipIf(!isSqlite)("counts the seats of an event type from its own events around that time", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { capacity: 5 })
    await test.api.book({ eventTypeId, startTime: "2027-01-05T10:00:00Z", ...visitor }, guest)
    await test.forget()
    const plans = await plansOf(test.database, async () => test.api.getAvailability({ eventTypeId, ...tuesday }, guest))
    expect(plans.filter((plan) => !isByIndex(plan))).toEqual([])
    const seats = plans.filter((plan) => plan.includes("eventTypeId=? AND startTime>? AND startTime<?"))
    expect(seats.length).toBeGreaterThanOrEqual(2)
  })

  it("is open day and night when the hours are", async () => {
    const test = setup()
    const always = Object.fromEntries(
      Object.keys({ ...weekdays, SA: 1, SU: 1 }).map((day) => [day, [["00:00", "24:00"]]])
    )
    const { id } = await openForBooking(test, { durationMinutes: 180 }, { hours: always })
    expect(await times(test, id)).toEqual(["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"])
  })
})
