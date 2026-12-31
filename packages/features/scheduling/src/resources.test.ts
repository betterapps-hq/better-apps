import { isSqlite } from "@better-apps/testing/database"
// Rooms and anything else that only one event can use at a time.
import { describe, expect, it, vi } from "vite-plus/test"
import { z } from "zod"
import {
  at,
  everyDay,
  guest,
  hostedBy,
  limitQueries,
  openTeam,
  plansOf,
  refusal,
  setup,
  setupMeanwhile,
  stopTheClock,
  visitor,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { openClub, whyNot } from "../test/club.js"
import type { SchedulingOptions } from "./options.js"

stopTheClock()

type Options = Parameters<typeof setup>[0]

/** What someone who books is told when a resource is in the way: nothing about it. */
const justNotOpen = {
  code: "TAKEN",
  message: "That time isn't open. Pick another one.",
  paths: undefined,
  reasons: undefined
}

/** Whoever sees the event can be told where it is, so what's in the way has its name. */
const placed = { isLocationPublic: true }

const inOrder = (...ids: string[]) => [...ids].sort()

describe("a resource", () => {
  it("is made, changed and deleted by the app's own server", async () => {
    const { test, api, scheduleId, ada } = await openClub()
    const { resource } = await api.createResource({ scheduleId }, ada)
    expect(resource).toEqual({ id: resource.id, orgId: "acme", scheduleId })
    const { id: resourceId } = resource
    expect((await api.createResource({}, ada)).resource).toMatchObject({ orgId: "acme", scheduleId: null })
    expect((await api.createResource()).resource).toMatchObject({ orgId: null, scheduleId: null })
    expect((await api.updateResource({ resourceId, scheduleId: null })).resource).toEqual({
      ...resource,
      scheduleId: null
    })
    await api.updateResource({ resourceId, scheduleId: null })
    await api.deleteResource({ resourceId })
    expect(await refusal(api.deleteResource({ resourceId }))).toBe("NOT_FOUND")
    expect(await refusal(api.updateResource({ resourceId, scheduleId }))).toBe("NOT_FOUND")
    for (const name of ["createResource", "updateResource", "deleteResource"]) {
      const request = new Request(`https://app.test/api/apps/scheduling/${name}`, { method: "POST", body: "{}" })
      expect((await test.app.handler(request)).status).toBe(404)
    }
  })

  it("takes only the hours of a location in its own organization", async () => {
    const { api, maya, addHall, hallA, openLocation } = await openClub()
    const mayas = (await api.listSchedules({}, maya)).schedules[0]!.id
    const elsewhere = await openLocation({ orgId: "globex" })
    for (const scheduleId of [mayas, elsewhere, "gone"]) {
      expect(await whyNot(addHall({ scheduleId }))).toMatchObject({ code: "INVALID_INPUT", paths: [["scheduleId"]] })
      expect(await refusal(api.updateResource({ resourceId: hallA, scheduleId }))).toBe("INVALID_INPUT")
    }
  })

  it("is only for its own organization, wherever it's named", async () => {
    const { test, api, maya, ada, hallA, make, addHall } = await openClub()
    const theirs = await addHall({ orgId: "globex", scheduleId: null })
    const eventTypeId = await openTeam(test, hostedBy("maya"))
    const { event } = await make("2027-01-05T10:00", [hallA])
    const { seriesId } = await make("2027-01-06T10:00", [hallA], { recurrence: "FREQ=WEEKLY;COUNT=2" })
    const ask = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }
    const person = { ...visitor }
    for (const id of [theirs, "gone"]) {
      const resourceIds = [hallA, id].sort()
      const calls = [
        make("2027-01-07T10:00", resourceIds),
        make("2027-01-07T10:00", resourceIds, { allowConflicts: true }),
        make("2027-01-07T10:00", resourceIds, { recurrence: "FREQ=WEEKLY;COUNT=2" }),
        api.updateEvent({ eventId: event.id, resourceIds }, maya),
        api.updateSeries({ seriesId: seriesId!, resourceIds }, maya),
        api.createEventType({ title: "Lesson", resourceIds }, maya),
        api.updateEventType({ eventTypeId, resourceIds }, ada),
        api.getAvailability({ eventTypeId, resourceIds, ...ask }, maya),
        api.getAvailability({ resourceIds, ...ask }, maya),
        api.book({ eventTypeId, startTime: at("2027-01-05T12:00"), person, resourceIds }, maya)
      ]
      const refusals = await Promise.all(calls.map(whyNot))
      const refused = { code: "INVALID_INPUT", paths: [["resourceIds"]] }
      expect(refusals).toMatchObject(refusals.map(() => refused))
    }
    await checkEverything(test)
  })

  it("can't be deleted while something uses it, and is lost by what's over", async () => {
    const { test, api, maya, ada, hallA, hallB, make, uses } = await openClub()
    const remove = async () => api.deleteResource({ resourceId: hallA })
    const eventTypeId = await openTeam(test, hostedBy("maya"), { resourceIds: [hallA] })
    expect(await whyNot(remove())).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("event type") })
    await api.updateEventType({ eventTypeId, resourceIds: [] }, ada)
    const { event } = await make("2027-01-05T10:00", [hallA])
    expect(await whyNot(remove())).toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("An event uses")
    })
    await api.cancelEvent({ eventId: event.id }, maya)
    const { seriesId } = await make("2027-01-06T10:00", [hallA], { recurrence: "FREQ=WEEKLY;COUNT=2" })
    await api.updateEvent(
      { eventId: (await api.listEvents({ seriesId: seriesId! }, maya)).events[1]!.id, resourceIds: [] },
      maya
    )
    await test.goTo(at("2027-01-06T10:30"))
    expect(await refusal(remove())).toBe("CONFLICT")
    await test.goTo(at("2027-01-06T12:00"))
    // Only the series itself has it now, and all of its dates are on the calendar, without the hall.
    expect((await api.getSeries({ seriesId: seriesId! }, maya)).series.resourceIds).toEqual([hallA])
    await remove()
    expect((await api.getSeries({ seriesId: seriesId! }, maya)).series.resourceIds).toEqual([])
    expect(await uses(event.id)).toEqual([])
    expect(await refusal(api.updateEvent({ eventId: event.id, resourceIds: [hallA], title: "Epee" }, maya))).not.toBe(
      ""
    )
    await api.deleteResource({ resourceId: hallB })
    await checkEverything(test)
  })

  it("goes from archived event types, which are booked by nobody, once it's deleted", async () => {
    const { test, api, ada, hallA, hallB, make } = await openClub()
    const typeWith = async (resourceIds: string[]) => openTeam(test, hostedBy("maya"), { resourceIds })
    const isArchived = true
    const [old, older, current] = [await typeWith([hallA, hallB]), await typeWith([hallA]), await typeWith([hallB])]
    await api.updateEventType({ eventTypeId: older, isArchived }, ada)
    const remove = async () => api.deleteResource({ resourceId: hallA })
    expect(await whyNot(remove())).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("event type") })
    const usesOf = async (eventTypeId: string) => (await api.getEventType({ eventTypeId }, ada)).eventType.resourceIds
    // Nothing goes when it's refused.
    expect(await usesOf(older)).toEqual([hallA])
    await api.updateEventType({ eventTypeId: old, isArchived }, ada)
    const { event } = await make("2027-01-05T10:00", [hallA])
    expect(await refusal(remove())).toBe("CONFLICT")
    expect(await usesOf(old)).toEqual(inOrder(hallA, hallB))
    await api.cancelEvent({ eventId: event.id }, ada)
    await remove()
    expect([await usesOf(old), await usesOf(older), await usesOf(current)]).toEqual([[hallB], [], [hallB]])
    await api.updateEventType({ eventTypeId: older, isArchived: false }, ada)
    await checkEverything(test)
  })

  it("stays, with all that uses it, when an event type is brought back at that moment", async () => {
    const { test, before } = setupMeanwhile()
    const { api, ada, hallA } = await openClub(test)
    const eventTypeId = await openTeam(test, hostedBy("maya"), { resourceIds: [hallA] })
    await api.updateEventType({ eventTypeId, isArchived: true }, ada)
    before("batch", async () => api.updateEventType({ eventTypeId, isArchived: false }, ada))
    expect(await refusal(api.deleteResource({ resourceId: hallA }))).toBe("CONFLICT")
    expect((await api.getEventType({ eventTypeId }, ada)).eventType.resourceIds).toEqual([hallA])
    // It's as it was, so something can use it.
    await api.createEvent({ title: "Epee", startTime: at("2027-01-05T10:00"), resourceIds: [hallA] }, ada)
    await checkEverything(test)
  })

  it("can't be deleted between two dates of a series with no end", async () => {
    const app = setup({ limits: { daysPlannedAhead: 7 } }) as TestApp
    const { test, api, maya, ada, hallA, make } = await openClub(app)
    const recurrence = "FREQ=WEEKLY;INTERVAL=3"
    const { seriesId } = await make("2027-01-05T10:00", [hallA], { recurrence })
    await test.goTo(at("2027-01-05T07:00"))
    await test.goTo(at("2027-01-06T12:00"))
    expect(await refusal(api.deleteResource({ resourceId: hallA }))).toBe("CONFLICT")
    const { events } = await api.listEvents({ seriesId: seriesId! }, ada)
    expect(events).toMatchObject([{ startTime: at("2027-01-26T10:00"), resourceIds: [hallA] }])
    await api.cancelSeries({ seriesId: seriesId! }, maya)
    await api.deleteResource({ resourceId: hallA })
    await checkEverything(test)
  })

  it("keeps its location's hours from being deleted", async () => {
    const { api, scheduleId, hallA, hallB, openLocation } = await openClub()
    expect(await whyNot(api.deleteSchedule({ scheduleId }))).toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("A resource")
    })
    await api.updateResource({ resourceId: hallA, scheduleId: await openLocation() })
    expect(await refusal(api.deleteSchedule({ scheduleId }))).toBe("CONFLICT")
    await api.updateResource({ resourceId: hallB, scheduleId: null })
    await api.deleteSchedule({ scheduleId })
  })

  it("goes with its organization, a part at a time", async () => {
    const { test, api, make, hallA, addHall } = await openClub()
    await openTeam(test, hostedBy("maya"), { resourceIds: [hallA] })
    await make("2027-01-05T10:00", [hallA])
    for (let count = 0; count < 25; count += 1) {
      await addHall()
    }
    const theirs = await addHall({ orgId: "globex", scheduleId: null })
    for (let done = false; !done;) {
      ;({ done } = await api.removeOrganization({ orgId: "acme" }))
    }
    expect((await test.rows("scheduling.resource")).map(({ id }) => id)).toEqual([theirs])
    const links = ["scheduling.eventTypeResource", "scheduling.eventSeriesResource", "scheduling.eventResource"]
    expect(await Promise.all(links.map(test.rows))).toEqual([[], [], []])
  })
})

describe("an event's resources", () => {
  it("are taken from its start to its end, and by nothing else then", async () => {
    const { test, api, maya, hallA, hallB, make, uses, free } = await openClub()
    const { event, overlaps } = await make("2027-01-05T10:00", [hallB, hallA, hallA])
    expect(event.resourceIds).toEqual(inOrder(hallA, hallB))
    expect([overlaps, await uses(event.id)]).toEqual([[], inOrder(hallA, hallB)])
    expect(await free([hallA])).toEqual(["08:00-10:00", "11:00-22:00"])
    // Someone else's event can't have it, not even for a minute.
    for (const time of ["2027-01-05T09:01", "2027-01-05T10:00", "2027-01-05T10:59"]) {
      expect(await whyNot(make(time, [hallA], {}, test.as("theo")))).toEqual({
        code: "TAKEN",
        message: "Another event has this resource at that time.",
        paths: [[at(time).toISOString(), hallA]],
        reasons: ["taken"]
      })
    }
    // One event can end when the next one starts.
    await make("2027-01-05T09:00", [hallA])
    await make("2027-01-05T11:00", [hallA], {}, test.as("theo"))
    await make("2027-01-05T10:00", [], {}, test.as("theo"))
    expect(await free([hallA])).toEqual(["08:00-09:00", "12:00-22:00"])
    await api.cancelEvent({ eventId: event.id }, maya)
    expect(await free([hallA])).toEqual(["08:00-09:00", "10:00-11:00", "12:00-22:00"])
    await checkEverything(test, {
      all: new Set(),
      over: new Set((await api.listEvents({}, maya)).events.map(({ id }) => id))
    })
  })

  it("have to be open, whole", async () => {
    const { api, hallA, addHall, make } = await openClub()
    const closed = { code: "TAKEN", message: "This resource is closed at that time.", reasons: ["closed"] }
    expect(await whyNot(make("2027-01-05T07:30", [hallA]))).toMatchObject(closed)
    expect(await whyNot(make("2027-01-05T21:30", [hallA]))).toMatchObject(closed)
    const always = await addHall({ scheduleId: null })
    await make("2027-01-05T23:30", [always])
    // What's booked stays when the hours change.
    const { event } = await make("2027-01-05T20:00", [hallA])
    const { schedule } = await api.createSchedule({
      userId: null,
      orgId: "acme",
      name: "Winter",
      timeZone: "Europe/London",
      hours: everyDay(["08:00", "12:00"])
    })
    await api.updateResource({ resourceId: hallA, scheduleId: schedule.id })
    expect((await api.getEvent({ eventId: event.id })).event).toMatchObject({
      status: "scheduled",
      resourceIds: [hallA]
    })
    expect(await whyNot(make("2027-01-06T20:00", [hallA]))).toMatchObject(closed)
  })

  it("can be used twice when a host says so, and the answer says what's in the way", async () => {
    const { test, hallA, hallB, make, free } = await openClub()
    const { event: first } = await make("2027-01-05T21:00", [hallA], placed)
    const more = { allowConflicts: true, durationMinutes: 120, title: "Social" }
    const { event, overlaps } = await make("2027-01-05T20:30", [hallA, hallB], more, test.as("theo"))
    const about = { userId: null, forEventId: event.id }
    const closed = { startTime: at("2027-01-05T22:00"), endTime: at("2027-01-05T22:30"), eventId: null, title: null }
    const taken = { startTime: first.startTime, endTime: first.endTime, eventId: first.id, title: "Epee" }
    expect(overlaps).toHaveLength(3)
    expect(overlaps).toEqual(
      expect.arrayContaining([
        { ...about, resourceId: hallA, ...taken },
        { ...about, resourceId: hallA, ...closed },
        { ...about, resourceId: hallB, ...closed }
      ])
    )
    expect(await free([hallA])).toEqual(["08:00-20:30"])
    await checkEverything(test, { all: new Set([event.id]), over: new Set([event.id]) })
  })

  it("come along when it moves, and can be changed on their own", async () => {
    const { test, api, maya, theo, hallA, hallB, make, uses, free } = await openClub()
    const { event } = await make("2027-01-05T10:00", [hallA])
    const { event: other } = await make("2027-01-05T14:00", [hallA], placed, theo)
    const update = async (input: object) => api.updateEvent({ eventId: event.id, ...input }, maya)
    // Its own old time isn't in the way.
    await update({ startTime: at("2027-01-05T10:30") })
    expect(await free([hallA])).toEqual(["08:00-10:30", "11:30-14:00", "15:00-22:00"])
    await test.forget()
    expect(await whyNot(update({ startTime: at("2027-01-05T13:30") }))).toMatchObject({
      code: "TAKEN",
      paths: [[event.id, hallA]]
    })
    expect(await refusal(update({ durationMinutes: 300 }))).toBe("TAKEN")
    expect(await test.sent()).toEqual([])
    await update({ startTime: at("2027-01-05T13:30"), resourceIds: [hallB] })
    expect(await uses(event.id)).toEqual([hallB])
    expect(await whyNot(update({ resourceIds: [hallA, hallB] }))).toMatchObject({ paths: [[event.id, hallA]] })
    const { overlaps } = await update({ resourceIds: [hallA], allowConflicts: true })
    expect(overlaps).toMatchObject([{ resourceId: hallA, userId: null, eventId: other.id, forEventId: event.id }])
    // Nothing new is asked of it, so another change doesn't mind.
    expect((await update({ title: "Foil" })).overlaps).toEqual([])
    await update({ resourceIds: [hallA] })
    await update({ resourceIds: [] })
    const told = (await test.sent("event.updated")).map(({ data }) => {
      const { changed, previousResourceIds } = data as { changed: string[]; previousResourceIds: string[] | null }
      return [changed.includes("resourceIds"), previousResourceIds]
    })
    expect(told).toEqual([
      [true, [hallA]],
      [true, [hallB]],
      [false, null],
      [true, [hallA]]
    ])
    await checkEverything(test)
  })

  it("are needed again when it comes back", async () => {
    const { test, api, maya, theo, hallA, hallB, make } = await openClub()
    const { event } = await make("2027-01-05T10:00", [hallA])
    const { eventId } = { eventId: event.id }
    await api.cancelEvent({ eventId }, maya)
    expect(await refusal(api.updateEvent({ eventId, resourceIds: [hallB] }, maya))).toBe("CONFLICT")
    const { event: other } = await make("2027-01-05T10:30", [hallA], {}, theo)
    const bringBack = async (more: object = {}) => api.updateEvent({ eventId, status: "scheduled", ...more }, maya)
    expect(await whyNot(bringBack())).toMatchObject({ code: "TAKEN", paths: [[eventId, hallA]] })
    await bringBack({ resourceIds: [hallB] })
    await api.cancelEvent({ eventId }, maya)
    await api.cancelEvent({ eventId: other.id }, theo)
    await bringBack({ resourceIds: [hallA] })
    await checkEverything(test)
  })

  it("find it in lists", async () => {
    const { api, maya, hallA, hallB, make } = await openClub()
    const { event: first } = await make("2027-01-05T10:00", [hallA], { isPublic: true })
    const { event: both } = await make("2027-01-05T12:00", [hallA, hallB])
    const { event: second } = await make("2027-01-05T14:00", [hallB])
    const { seriesId } = await make("2027-01-06T10:00", [hallB], { recurrence: "FREQ=WEEKLY;COUNT=2" })
    const { booking } = await api.book({ eventId: first.id, ...visitor }, guest)
    const idsIn = async (resourceId: string | string[], to = at("2027-01-06T00:00")) =>
      (await api.listEvents({ resourceId, from: at("2027-01-05T00:00"), to }, maya)).events.map(({ id }) => id)
    expect(await idsIn(hallA)).toEqual([first.id, both.id])
    expect(await idsIn(hallB)).toEqual([both.id, second.id])
    expect(await idsIn([hallA, hallB])).toEqual([first.id, both.id, second.id])
    expect(await idsIn("gone")).toEqual([])
    expect((await api.listSeries({ resourceId: hallB }, maya)).series.map(({ id }) => id)).toEqual([seriesId])
    expect((await api.listSeries({ resourceId: hallA }, maya)).series).toEqual([])
    expect((await api.listBookings({ resourceId: hallA }, maya)).bookings.map((one) => one.booking.id)).toEqual([
      booking.id
    ])
    expect((await api.listBookings({ resourceId: hallB }, maya)).bookings).toEqual([])
  })

  it("are hidden with the location, and then nobody finds it by them", async () => {
    const { test, api, maya, theo, ada, hallA, hallB, make } = await openClub(
      setup({ canView: () => true, canViewBooking: () => true }) as TestApp
    )
    const day = { from: at("2027-01-05T00:00"), to: at("2027-01-13T00:00") }
    const isPublic = true
    const { event: secret } = await make("2027-01-05T10:00", [hallA], { isPublic, location: "Hall A" })
    const { event: open } = await make("2027-01-05T12:00", [hallA], { isPublic, isLocationPublic: true })
    const weekly = { recurrence: "FREQ=WEEKLY;COUNT=2", isPublic }
    const { seriesId } = await make("2027-01-06T10:00", [hallB], weekly)
    const { seriesId: shownSeries } = await make("2027-01-06T12:00", [hallB], { ...weekly, isLocationPublic: true })
    const secretType = await openTeam(test, hostedBy("maya"), { resourceIds: [hallA] })
    const openType = await openTeam(test, hostedBy("maya"), { resourceIds: [hallA], isLocationPublic: true })
    const { booking } = await api.book({ eventId: secret.id, ...visitor }, guest)
    /** What someone is told that each thing uses, and what they find by the resources. */
    const seenBy = async (as: object) => ({
      event: (await api.getEvent({ eventId: secret.id }, as)).event.resourceIds,
      series: (await api.getSeries({ seriesId: seriesId! }, as)).series.resourceIds,
      eventType: (await api.getEventType({ eventTypeId: secretType }, as)).eventType.resourceIds,
      events: (await api.listEvents({ resourceId: hallA, orgId: "acme", ...day }, as)).events.map(({ id }) => id),
      allSeries: (await api.listSeries({ resourceId: [hallA, hallB] }, as)).series.map(({ id }) => id).sort(),
      eventTypes: (await api.listEventTypes({ resourceId: hallA }, as)).eventTypes.map(({ id }) => id).sort()
    })
    const everything = {
      event: [hallA],
      series: [hallB],
      eventType: [hallA],
      events: [secret.id, open.id],
      allSeries: inOrder(seriesId!, shownSeries!),
      eventTypes: inOrder(secretType, openType)
    }
    expect(await seenBy(maya)).toEqual(everything)
    expect(await seenBy({})).toEqual(everything)
    const onlyPublic = {
      event: [],
      series: [],
      eventType: [],
      events: [open.id],
      allSeries: [shownSeries],
      eventTypes: [openType]
    }
    expect([await seenBy(theo), await seenBy(guest)]).toEqual([onlyPublic, onlyPublic])
    // Everyone's bookings are for him to see, but not where they are.
    const bookingsIn = async (as: object) =>
      (await api.listBookings({ resourceId: hallA }, as)).bookings.map((one) => one.booking.id)
    expect([await bookingsIn(maya), await bookingsIn(theo)]).toEqual([[booking.id], []])
    expect((await api.listBookings({}, theo)).bookings.map((one) => one.booking.id)).toEqual([booking.id])
    // With a place in it, he's told.
    await api.book({ eventId: secret.id }, theo)
    expect((await api.getEvent({ eventId: secret.id }, theo)).event.resourceIds).toEqual([hallA])
    expect(await bookingsIn(theo)).toContain((await api.listBookings({ mine: true }, theo)).bookings[0]!.booking.id)
    expect((await api.listEventTypes({ resourceId: [] }, ada)).eventTypes).toEqual([])
    expect((await api.listEventTypes({ resourceId: "gone" }, ada)).eventTypes).toEqual([])
  })

  it.each<{ who: string; options: Options }>([
    { who: "a manager by the app's rule", options: {} },
    { who: "only a host", options: { canManage: undefined } }
  ])("aren't given away by whether a list goes on, or where, when $who can know them", async ({ options }) => {
    const club = await openClub(setup({ canView: () => true, canViewBooking: () => true, ...options }) as TestApp)
    const { test, api, maya, theo, hallA, make } = club
    // Two say where they are, and four don't.
    const isOpen = [false, true, false, false, true, false]
    const events: string[] = []
    const series: string[] = []
    const eventTypes: string[] = []
    const bookings: string[] = []
    for (const [index, isLocationPublic] of isOpen.entries()) {
      const more = { isPublic: true, isLocationPublic }
      const one = await make(`2027-01-05T${10 + index}:00`, [hallA], more)
      events.push(one.event.id)
      bookings.push((await api.book({ eventId: one.event.id, ...visitor }, guest)).booking.id)
      const weekly = await make(`2027-01-06T${10 + index}:00`, [hallA], { ...more, recurrence: "FREQ=WEEKLY;COUNT=2" })
      series.push(weekly.seriesId!)
      const settings = { orgId: "acme", resourceIds: [hallA], isLocationPublic }
      eventTypes.push(await openTeam({ api, as: () => ({}) as never }, hostedBy("maya"), settings))
    }
    const asked = { resourceId: hallA, orgId: "acme", limit: 1 }
    const day = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }
    type Page = { ids: string[]; cursor: string | null }
    const idsOf = (list: { id: string }[]) => list.map(({ id }) => id)
    const lists = {
      events: async (more: object, as: object): Promise<Page> => {
        const { events: found, cursor } = await api.listEvents({ ...asked, ...day, ...more }, as)
        return { ids: idsOf(found), cursor }
      },
      series: async (more: object, as: object): Promise<Page> => {
        const { series: found, cursor } = await api.listSeries({ ...asked, ...more }, as)
        return { ids: idsOf(found), cursor }
      },
      eventTypes: async (more: object, as: object): Promise<Page> => {
        const { eventTypes: found, cursor } = await api.listEventTypes({ ...asked, ...more }, as)
        return { ids: idsOf(found), cursor }
      },
      bookings: async (more: object, as: object): Promise<Page> => {
        const { bookings: found, cursor } = await api.listBookings({ ...asked, ...day, ...more }, as)
        return { ids: idsOf(found.map(({ booking }) => booking)), cursor }
      }
    }
    /** Everything that someone gets from a list, page by page, and how many times it says that there's more. */
    const readAll = async (list: keyof typeof lists, as: object) => {
      const ids: string[] = []
      const cursors: string[] = []
      let cursor: string | null = null
      do {
        const page: Page = await lists[list](cursor === null ? {} : { cursor }, as)
        ids.push(...page.ids)
        cursors.push(...(page.cursor === null ? [] : [page.cursor]))
        cursor = page.cursor
      } while (cursor !== null)
      return { ids: ids.sort(), cursors }
    }
    /** What a cursor is about. Anybody can read one. */
    const idIn = (cursor: string) => (JSON.parse(Buffer.from(cursor, "base64url").toString()) as string[]).at(-1)!
    const made = { events, series, eventTypes }
    for (const [list, ids] of Object.entries(made) as [keyof typeof made, string[]][]) {
      const open = ids.filter((_, index) => isOpen[index])
      for (const as of [theo, guest]) {
        const { ids: found, cursors } = await readAll(list, as)
        expect(found).toEqual(inOrder(...open))
        // One for the first page only, and it's about what was on that.
        expect(cursors.map((cursor) => open.includes(idIn(cursor)))).toEqual([true])
      }
      expect((await readAll(list, maya)).ids).toEqual(inOrder(...ids))
    }
    // Nobody but its own people is told where someone's booking is, unless everyone is.
    const seen = await readAll("bookings", theo)
    expect(seen.ids).toEqual(inOrder(...bookings.filter((_, index) => isOpen[index])))
    expect(seen.cursors).toHaveLength(1)
    expect((await readAll("bookings", maya)).ids).toEqual(inOrder(...bookings))
    expect(test.errors).toEqual([])
  })

  it("take few queries to look for when a lot of events keep theirs from someone", async () => {
    const countFor = async (options: Options, who: "theo" | "visitor") => {
      const { test, api, theo, ada, make } = await openClub(setup({ canView: () => true, ...options }) as TestApp)
      const { resource } = await api.createResource({}, ada)
      const daily = { recurrence: "FREQ=DAILY;COUNT=250", isPublic: true }
      await make("2027-01-05T10:00", [resource.id], daily)
      const list = async () =>
        api.listEvents({ resourceId: resource.id, orgId: "acme", limit: 1 }, who === "theo" ? theo : guest)
      const { result, queries } = await limitQueries(test.database)(list)
      expect(result).toMatchObject({ events: [], cursor: null })
      return queries
    }
    // The app's rule is asked about each event, so those are read, and more of them each time.
    expect(await countFor({}, "theo")).toBeLessThanOrEqual(30)
    // For anyone else, the database knows.
    expect(await countFor({}, "visitor")).toBeLessThanOrEqual(2)
    expect(await countFor({ canManage: undefined }, "theo")).toBeLessThanOrEqual(2)
  })

  it("can decide who sees it", async () => {
    let hall = ""
    const { test, api, theo, hallA, hallB, make } = await openClub(
      setup({ canView: () => ({ resourceId: hall }) }) as TestApp
    )
    hall = hallA
    const { event } = await make("2027-01-05T10:00", [hallA])
    const { event: hidden } = await make("2027-01-05T12:00", [hallB])
    const shown = await openTeam(test, hostedBy("maya"), { resourceIds: [hallA], isPublic: false })
    await openTeam(test, hostedBy("maya"), { resourceIds: [hallB], isPublic: false })
    expect((await api.listEventTypes({}, theo)).eventTypes.map(({ id }) => id)).toEqual([shown])
    const { events } = await api.listEvents({}, theo)
    // He sees it because of the hall, but only its own people are told where it is.
    expect(events.map(({ id, resourceIds }) => [id, resourceIds])).toEqual([[event.id, []]])
    expect(await refusal(api.getEvent({ eventId: hidden.id }, theo))).toBe("NOT_FOUND")
    expect(test.errors).toEqual([])
  })
})

describe("a series with a hall", () => {
  /** Epee on Tuesdays and Thursdays at ten, in Hall A. */
  async function openSeries(more: object = {}) {
    const club = await openClub()
    const { seriesId, ...made } = await club.make("2027-01-05T10:00", [club.hallA], {
      recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=6",
      ...more
    })
    const dates = async () => (await club.api.listEvents({ seriesId: seriesId!, limit: 100 }, club.maya)).events
    return {
      ...club,
      made,
      seriesId: seriesId!,
      ids: (await dates()).map(({ id }) => id),
      dates,
      halls: async () => (await dates()).map(({ resourceIds }) => resourceIds.join()),
      update: async (input: object) => club.api.updateSeries({ seriesId: seriesId!, ...input }, club.maya)
    }
  }

  it("has it on every date, except one that's moved to another", async () => {
    const { test, api, maya, seriesId, ids, hallA, hallB, halls, free, update } = await openSeries()
    expect((await api.getSeries({ seriesId }, maya)).series.resourceIds).toEqual([hallA])
    expect(await halls()).toEqual(ids.map(() => hallA))
    await api.updateEvent({ eventId: ids[2]!, resourceIds: [hallB] }, maya)
    expect(await free([hallA], "2027-01-12")).toEqual(["08:00-22:00"])
    expect(await free([hallB], "2027-01-12")).toEqual(["08:00-10:00", "11:00-22:00"])
    expect(await free([hallA], "2027-01-14")).toEqual(["08:00-10:00", "11:00-22:00"])
    await test.forget()
    // The series moves to no hall at all, and the date that was moved alone stays where it is.
    const { series, overlaps } = await update({ resourceIds: [], title: "Beginners" })
    expect([series.resourceIds, overlaps]).toEqual([[], []])
    expect(await halls()).toEqual(["", "", hallB, "", "", ""])
    expect((await test.sent("series.updated"))[0]?.data).toMatchObject({
      changed: ["title", "resourceIds"],
      previousResourceIds: [hallA],
      series: { resourceIds: [] }
    })
    await update({ title: "Epee" })
    expect((await test.sent("series.updated"))[1]?.data).toMatchObject({ previousResourceIds: null })
    // Back to where that date is, so it goes along again from now on.
    await update({ resourceIds: [hallB] })
    await update({ resourceIds: [hallA] })
    expect(await halls()).toEqual(ids.map(() => hallA))
    await checkEverything(test)
  })

  it("is refused with each date and hall that's taken, or goes ahead and says which", async () => {
    const { test, api, theo, hallA, hallB, make, ids, dates, update } = await openSeries()
    const { event: a } = await make("2027-02-09T10:30", [hallA], placed, theo)
    const { event: b } = await make("2027-02-16T09:30", [hallB], placed, theo)
    const weekly = { recurrence: "FREQ=WEEKLY;COUNT=4", title: "Foil" }
    const refused = await whyNot(make("2027-02-02T10:00", [hallA, hallB], weekly))
    expect(refused).toEqual({
      code: "TAKEN",
      message: "Some of these resources are taken or closed at that time. Pick others, or another time.",
      paths: [
        ["2027-02-09T10:00:00.000Z", hallA],
        ["2027-02-16T10:00:00.000Z", hallB]
      ],
      reasons: ["taken", "taken"]
    })
    expect((await api.listSeries({}, test.as("maya"))).series).toHaveLength(1)
    const made = await make("2027-02-02T10:00", [hallA, hallB], { ...weekly, allowConflicts: true })
    const foil = (await api.listEvents({ seriesId: made.seriesId! }, test.as("maya"))).events
    expect(made.overlaps).toMatchObject([
      { resourceId: hallA, eventId: a.id, forEventId: foil[1]!.id },
      { resourceId: hallB, eventId: b.id, forEventId: foil[2]!.id }
    ])
    // Moving the first series there is refused as well, by its own dates.
    const { event: inTheWay } = await make("2027-01-14T12:30", [hallA], placed, theo)
    const twelve = { startTime: at("2027-01-05T12:00") }
    expect(await whyNot(update(twelve))).toMatchObject({ code: "TAKEN", paths: [[ids[3], hallA]] })
    expect((await dates())[0]?.startTime).toEqual(at("2027-01-05T10:00"))
    expect((await update({ ...twelve, allowConflicts: true })).overlaps).toMatchObject([
      { resourceId: hallA, eventId: inTheWay.id, forEventId: ids[3] }
    ])
    // Changing something else doesn't look at the halls again.
    expect((await update({ title: "Sabre" })).overlaps).toEqual([])
    await checkEverything(test, {
      all: new Set([foil[1]!.id, foil[2]!.id, ids[3]!]),
      over: new Set([...foil.map(({ id }) => id), ...ids])
    })
  })

  it("can move past its own dates", async () => {
    const { test, hallA, hallB, make, api, maya, free } = await openClub(),
      daily = { recurrence: "FREQ=DAILY;COUNT=5", durationMinutes: 12 * 60 }
    const { seriesId } = await make("2027-01-05T09:00", [hallA], daily)
    // Every date takes the time that the next one had.
    await api.updateSeries({ seriesId: seriesId!, startTime: at("2027-01-05T10:00") }, maya)
    expect(await free([hallA], "2027-01-06")).toEqual(["08:00-10:00"])
    const always = { ...daily, durationMinutes: 25 * 60 }
    const refused = await whyNot(make("2027-02-01T09:00", [hallB], always))
    expect(refused?.code).toBe("TAKEN")
    await checkEverything(test)
  })

  it("can't be in one hall twice, also with itself", async () => {
    const { api, make, maya } = await openClub()
    const always = (await api.createResource({ orgId: "acme" })).resource.id
    const nights = { recurrence: "FREQ=DAILY;COUNT=3", durationMinutes: 25 * 60 }
    expect(await whyNot(make("2027-02-01T09:00", [always], nights))).toMatchObject({
      code: "TAKEN",
      paths: [
        ["2027-02-02T09:00:00.000Z", always],
        ["2027-02-03T09:00:00.000Z", always]
      ]
    })
    const made = await make("2027-02-01T09:00", [always], { ...nights, allowConflicts: true })
    const dates = (await api.listEvents({ seriesId: made.seriesId! }, maya)).events.map(({ id }) => id)
    const ofHall = made.overlaps.filter(({ resourceId }) => resourceId === always)
    expect(ofHall.map(({ eventId, forEventId }) => [eventId, forEventId])).toEqual([
      [dates[0], dates[1]],
      [dates[1], dates[2]]
    ])
  })

  it("adds a later date without the hall when that's taken, and says so", async () => {
    const club = await openClub()
    const { test, api, maya, theo, hallA, hallB, make, free } = club
    const { seriesId } = await make("2027-01-05T10:00", [hallA, hallB], { recurrence: "FREQ=WEEKLY" })
    const dates = async () => {
      const { events, cursor } = await api.listEvents({ seriesId: seriesId!, limit: 100 }, maya)
      expect(cursor).toBeNull()
      return events
    }
    const before = await dates()
    const last = before.at(-1)!.startTime.getTime()
    const [next, afterThat] = [1, 2].map((weeks) => new Date(last + weeks * 7 * 86_400_000))
    const { event: other } = await make(
      "2027-01-05T10:00",
      [],
      { startTime: next!, resourceIds: [hallA] } as object,
      theo
    )
    await test.forget()
    await test.goTo(at("2027-01-19T12:00"))
    const added = (await dates()).filter(({ startTime }) => startTime.getTime() > last)
    expect(added.map(({ startTime }) => startTime)).toEqual([next, afterThat])
    expect(added.map(({ resourceIds }) => resourceIds)).toEqual([[hallB], inOrder(hallA, hallB)])
    const told = (await test.sent("series.extended")).flatMap(
      ({ data }) => (data as { missingResources: unknown[] }).missingResources
    )
    expect(told).toEqual([{ eventId: added[0]!.id, resourceId: hallA }])
    // The series still has both, so a host can give it back once it's free.
    await api.cancelEvent({ eventId: other.id }, theo)
    await api.updateEvent({ eventId: added[0]!.id, resourceIds: [hallA, hallB] }, maya)
    expect(await free([hallA], next!.toISOString().slice(0, 10))).toEqual(["08:00-10:00", "11:00-22:00"])
    await checkEverything(test)
  })

  it("gives more dates its halls, and says when one of those is taken", async () => {
    const { test, theo, hallA, make, dates, update } = await openSeries()
    await make("2027-01-28T10:00", [hallA], {}, theo)
    const more = { recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=8" }
    expect(await whyNot(update(more))).toMatchObject({ code: "TAKEN", paths: [["2027-01-28T10:00:00.000Z", hallA]] })
    const { overlaps } = await update({ ...more, allowConflicts: true })
    const all = await dates()
    expect(all).toHaveLength(8)
    expect(overlaps).toMatchObject([{ resourceId: hallA, forEventId: all[7]!.id }])
    expect((await test.sent("series.extended"))[0]?.data).toMatchObject({ missingResources: [] })
  })

  it("frees its halls when it's cancelled, and only from there on", async () => {
    const { api, maya, theo, seriesId, ids, hallA, make, free } = await openSeries()
    await api.cancelSeries({ seriesId, fromEventId: ids[2]! }, maya)
    expect(await free([hallA], "2027-01-07")).toEqual(["08:00-10:00", "11:00-22:00"])
    expect(await free([hallA], "2027-01-12")).toEqual(["08:00-22:00"])
    await make("2027-01-12T10:00", [hallA], {}, theo)
  })
})

describe("booking a time with a room", () => {
  type Settings = NonNullable<Parameters<typeof openTeam>[2]>

  async function openLessons(
    settings: Settings | ((halls: { hallA: string; hallB: string }) => Settings) = {},
    options: Options = {}
  ) {
    const club = await openClub(setup(options) as TestApp)
    const more = typeof settings === "function" ? settings(club) : settings
    const eventTypeId = await openTeam(club.test, hostedBy("maya"), { resourceIds: [club.hallA], ...more })
    return {
      ...club,
      eventTypeId,
      open: async (more: object = {}, as: object = guest, day = "2027-01-05") => {
        const from = at(`${day}T00:00`)
        const asked = { eventTypeId, from, to: new Date(from.getTime() + 24 * 3_600_000), ...more }
        const { slots } = await club.api.getAvailability(asked, as)
        return slots.map(({ startTime }) => startTime.getUTCHours())
      },
      book: async (time: string, more: object = {}, as: object = guest) =>
        club.api.book({ eventTypeId, startTime: at(time), name: "Sam Reyes", email: "sam@client.test", ...more }, as)
    }
  }
  const forSam = { person: { name: "Sam Reyes", email: "sam@client.test" }, name: undefined, email: undefined }

  it("needs both the host and the room", async () => {
    const { test, maya, theo, hallA, hallB, make, open, book, uses } = await openLessons()
    expect(await open()).toEqual([9, 10, 11, 12, 13, 14, 15, 16])
    await make("2027-01-05T10:30", [hallA], {}, theo)
    await make("2027-01-05T14:00", [hallB], {}, theo)
    expect(await open()).toEqual([9, 12, 13, 14, 15, 16])
    expect(await whyNot(book("2027-01-05T10:00"))).toEqual(justNotOpen)
    expect(await whyNot(book("2027-01-05T10:00", forSam, maya))).toEqual({
      code: "TAKEN",
      message: "Another event has this resource at that time.",
      paths: [["2027-01-05T10:00:00.000Z", hallA]],
      reasons: ["taken"]
    })
    // Not open for another reason, so it says nothing about the room.
    expect(await whyNot(book("2027-01-05T18:00", forSam, maya))).toEqual(justNotOpen)
    const { events } = await book("2027-01-05T09:00")
    expect(await uses(events[0]!.id)).toEqual([hallA])
    expect(events[0]!.resourceIds).toEqual([hallA])
    expect(await open()).toEqual([12, 13, 14, 15, 16])
    await checkEverything(test)
  })

  it("keeps the rooms that were booked when the event type gets others", async () => {
    const { api, ada, hallA, hallB, eventTypeId, open, book, uses, free } = await openLessons()
    const { events } = await book("2027-01-05T09:00")
    const { eventType } = await api.updateEventType({ eventTypeId, resourceIds: [hallB] }, ada)
    expect(eventType.resourceIds).toEqual([hallB])
    expect(await uses(events[0]!.id)).toEqual([hallA])
    expect([await free([hallA]), await free([hallB])]).toEqual([["08:00-09:00", "10:00-22:00"], ["08:00-22:00"]])
    expect(await open()).toEqual([10, 11, 12, 13, 14, 15, 16])
    await api.updateEventType({ eventTypeId, title: "Lesson" }, ada)
    expect((await api.getEventType({ eventTypeId }, ada)).eventType.resourceIds).toEqual([hallB])
  })

  it("shares a room between event types", async () => {
    const { test, hallA, open, book } = await openLessons()
    const other = await openTeam(test, hostedBy("theo"), { resourceIds: [hallA] })
    await test.api.book({ eventTypeId: other, startTime: at("2027-01-05T12:00"), ...visitor }, guest)
    expect(await open()).toEqual([9, 10, 11, 13, 14, 15, 16])
    expect(await refusal(book("2027-01-05T12:00"))).toBe("TAKEN")
    const { slots } = await test.api.getAvailability(
      { eventTypeId: [other], from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") },
      guest
    )
    expect(slots).toHaveLength(7)
  })

  it("lets a host pick another room, and nobody else", async () => {
    const { test, maya, hallA, hallB, theo, make, open, book, uses } = await openLessons()
    await make("2027-01-05T10:00", [hallA], {}, theo)
    const inB = { resourceIds: [hallB] }
    expect(await open(inB, maya)).toContain(10)
    expect(await refusal(open(inB))).toBe("FORBIDDEN")
    expect(await refusal(open(inB, theo))).toBe("FORBIDDEN")
    expect(await refusal(book("2027-01-05T10:00", inB))).toBe("FORBIDDEN")
    expect(await refusal(book("2027-01-05T10:00", { ...forSam, ...inB }, theo))).toBe("FORBIDDEN")
    expect(await refusal(book("2027-01-05T10:00", forSam, maya))).toBe("TAKEN")
    const { events } = await book("2027-01-05T10:00", { ...forSam, ...inB }, maya)
    expect(await uses(events[0]!.id)).toEqual([hallB])
    const none = await book("2027-01-05T11:00", { ...forSam, resourceIds: [] }, maya)
    expect(await uses(none.events[0]!.id)).toEqual([])
    await checkEverything(test)
  })

  it("gets the room that a visitor picked from the app's own hook", async () => {
    let hallOf: Record<string, string> = {}
    const options: SchedulingOptions<undefined, undefined, z.ZodObject<{ hall: z.ZodString }>> = {
      additionalFields: z.object({ hall: z.string() }),
      hooks: {
        before: {
          book: ({ input }) =>
            input.eventTypeId
              ? { ...input, resourceIds: [hallOf[input.additionalFields?.hall ?? ""] ?? "gone"] }
              : input
        }
      }
    }
    const { hallA, hallB, book, uses } = await openLessons({}, options as Options)
    hallOf = { a: hallA, b: hallB }
    const { events } = await book("2027-01-05T10:00", { additionalFields: { hall: "b" } })
    expect(await uses(events[0]!.id)).toEqual([hallB])
    expect(await whyNot(book("2027-01-05T10:00", { additionalFields: { hall: "c" } }))).toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it("goes over a room that's taken or closed when a host says so", async () => {
    const { test, theo, maya, hallA, make, book } = await openLessons()
    const { event: other } = await make("2027-01-05T10:00", [hallA], placed, theo)
    const over = { ...forSam, allowConflicts: true }
    const { events, overlaps } = await book("2027-01-05T10:30", over, maya)
    expect(overlaps).toEqual([
      {
        userId: null,
        resourceId: hallA,
        startTime: other.startTime,
        endTime: other.endTime,
        eventId: other.id,
        title: "Epee",
        forEventId: events[0]!.id
      }
    ])
    const early = await book("2027-01-05T06:00", over, maya)
    expect(early.overlaps).toMatchObject([
      {
        userId: null,
        resourceId: hallA,
        eventId: null,
        startTime: at("2027-01-05T06:00"),
        endTime: at("2027-01-05T07:00")
      }
    ])
    const ids = new Set([events[0]!.id, early.events[0]!.id])
    await checkEverything(test, { all: ids, over: ids })
  })

  it("has one event at a time in it, and seats in what's there", async () => {
    const { test, maya, hallA, hallB, open, book, uses } = await openLessons({
      capacity: 2,
      hosts: hostedBy("maya", "theo"),
      minimumBookingNotice: 0
    })
    const as = (name: string) => ({ name, email: `${name.toLowerCase()}@client.test` })
    const first = await book("2027-01-05T10:00", as("Ann"))
    // Theo is free then, but the hall isn't. The seat that's left is still open.
    expect(await open()).toContain(10)
    expect((await book("2027-01-05T10:00", as("Ben"))).events[0]!.id).toBe(first.events[0]!.id)
    expect(await open()).not.toContain(10)
    expect(await refusal(book("2027-01-05T10:00", as("Cat")))).toBe("FULL")
    // A host who names the other hall gets an event of its own there, and then the seats in it.
    const inB = { resourceIds: [hallB] }
    const forCat = { person: as("Cat"), name: undefined, email: undefined, ...inB }
    expect(await open(inB, test.as("ada"))).toContain(10)
    const second = await book("2027-01-05T10:00", forCat, test.as("ada"))
    expect(second.events[0]!.id).not.toBe(first.events[0]!.id)
    expect(await uses(second.events[0]!.id)).toEqual([hallB])
    const third = await book("2027-01-05T10:00", { ...forCat, person: as("Dan") }, test.as("ada"))
    expect(third.events[0]!.id).toBe(second.events[0]!.id)
    expect(await open({ resourceIds: [hallA] }, test.as("ada"))).not.toContain(10)
    expect(await refusal(test.api.updateEvent({ eventId: second.events[0]!.id, resourceIds: [hallA] }, maya))).not.toBe(
      ""
    )
    await checkEverything(test)
  })

  it("moves with its room", async () => {
    const { test, api, theo, maya, hallA, hallB, make, open, book, uses, free } = await openLessons()
    const { booking, events, key } = await book("2027-01-05T10:00")
    const about = { bookingId: booking.id, eventId: events[0]!.id, key: key! }
    const move = async (time: string, more: object = {}, as: object = guest) =>
      api.rescheduleBooking({ ...about, startTime: at(time), ...more }, as)
    await make("2027-01-05T14:00", [hallA], {}, theo)
    // The time it has now is open to itself.
    expect(await open({ bookingId: booking.id, key: key! })).toEqual([9, 10, 11, 12, 13, 15, 16])
    expect(await whyNot(move("2027-01-05T14:00"))).toEqual(justNotOpen)
    expect(await whyNot(move("2027-01-05T14:00", { key: undefined }, maya))).toMatchObject({
      code: "TAKEN",
      paths: [[about.eventId, hallA]],
      reasons: ["taken"]
    })
    await api.updateEventType({ eventTypeId: events[0]!.eventTypeId!, resourceIds: [hallB] }, test.as("ada"))
    // It keeps the one it was booked with.
    expect(await open({ bookingId: booking.id, key: key! })).not.toContain(14)
    await move("2027-01-05T11:00")
    expect(await uses(about.eventId)).toEqual([hallA])
    expect(await free([hallA])).toEqual(["08:00-11:00", "12:00-14:00", "15:00-22:00"])
    const { overlaps } = await move("2027-01-05T14:00", { allowConflicts: true, key: undefined }, maya)
    expect(overlaps).toMatchObject([{ resourceId: hallA, forEventId: about.eventId }])
    await checkEverything(test, { all: new Set([about.eventId]), over: new Set([about.eventId]) })
  })

  it("gives someone who moves out of an event another one with the same rooms", async () => {
    const { api, hallA, open, book, uses, eventTypeId, maya, theo, make } = await openLessons({ capacity: 3 })
    const ann = await book("2027-01-05T10:00", { name: "Ann", email: "ann@client.test" })
    await book("2027-01-05T10:00", { name: "Ben", email: "ben@client.test" })
    await make("2027-01-05T12:00", [hallA], {}, theo)
    const about = { bookingId: ann.booking.id, eventId: ann.events[0]!.id, key: ann.key! }
    expect(await open({ bookingId: about.bookingId, key: about.key })).toEqual([9, 11, 13, 14, 15, 16])
    const late = { ...about, startTime: at("2027-01-05T12:00") }
    expect(await whyNot(api.rescheduleBooking(late, guest))).toEqual(justNotOpen)
    expect(await whyNot(api.rescheduleBooking({ ...late, key: undefined }, maya))).toMatchObject({
      paths: [["2027-01-05T12:00:00.000Z", hallA]]
    })
    const { events } = await api.rescheduleBooking({ ...about, startTime: at("2027-01-05T11:00") }, guest)
    expect(events[0]!.id).not.toBe(about.eventId)
    expect(await uses(events[0]!.id)).toEqual([hallA])
    // Back to the event that still has the hall.
    const back = { ...about, eventId: events[0]!.id, startTime: at("2027-01-05T10:00") }
    expect((await api.rescheduleBooking(back, guest)).events[0]!.id).toBe(about.eventId)
    expect(eventTypeId).toBe(events[0]!.eventTypeId)
  })

  it("has to be free for a time that a host proposes, when they do and when it's picked", async () => {
    const { test, api, maya, theo, hallA, make, book } = await openLessons()
    const { booking, events, key } = await book("2027-01-05T10:00")
    const about = { bookingId: booking.id, eventId: events[0]!.id }
    await make("2027-01-05T19:00", [hallA], {}, theo)
    const propose = async (time: string) =>
      api.requestReschedule({ ...about, answer: "maybe", proposedTime: { startTime: at(time) } }, maya)
    expect(await whyNot(propose("2027-01-05T19:30"))).toMatchObject({ code: "TAKEN", paths: [[about.eventId, hallA]] })
    expect(await whyNot(propose("2027-01-05T06:00"))).toMatchObject({
      code: "TAKEN",
      message: "This resource is closed at that time.",
      reasons: ["closed"]
    })
    // Outside the host's own hours is fine, since they say so themselves.
    await propose("2027-01-05T20:00")
    const { event: other } = await make("2027-01-05T20:30", [hallA], {}, theo)
    const pick = async () => api.rescheduleBooking({ ...about, key: key!, startTime: at("2027-01-05T20:00") }, guest)
    expect(await whyNot(pick())).toEqual(justNotOpen)
    await api.cancelEvent({ eventId: other.id }, theo)
    expect((await pick()).booking.status).toBe("confirmed")
    await checkEverything(test)
  })

  it("frees the room of a request that nobody answers, also before its timer has run", async () => {
    const { test, api, theo, maya, hallA, make, open, book, free } = await openLessons({
      requiresConfirmation: true,
      confirmWithin: 60
    })
    const { booking } = await book("2027-01-05T10:00")
    expect(await open()).not.toContain(10)
    expect(await refusal(make("2027-01-05T10:00", [hallA], {}, theo))).toBe("TAKEN")
    vi.setSystemTime(at("2027-01-04T09:01"))
    expect(await open()).toContain(10)
    expect(await free([hallA])).toEqual(["08:00-22:00"])
    const { overlaps } = await make("2027-01-05T10:00", [hallA], {}, theo)
    expect(overlaps).toEqual([])
    expect((await api.getBooking({ bookingId: booking.id }, maya)).booking.status).toBe("declined")
    expect((await test.sent("booking.declined")).length).toBe(1)
    await checkEverything(test)
  })

  it("is held by a request that a host has said yes to just before that", async () => {
    const { test, api, theo, maya, hallA, make, book } = await openLessons({ requiresConfirmation: true })
    const { booking } = await book("2027-01-05T10:00")
    await api.answerRequest(
      {
        bookingId: booking.id,
        requestId: (await api.getBooking({ bookingId: booking.id }, maya)).booking.requestId!,
        status: "confirmed"
      },
      maya
    )
    vi.setSystemTime(at("2027-01-05T09:59"))
    expect(await refusal(make("2027-01-05T10:00", [hallA], {}, theo))).toBe("TAKEN")
    await checkEverything(test)
  })

  it("is asked about for each date of an appointment that repeats", async () => {
    const { test, api, maya, theo, hallA, hallB, make, book, uses } = await openLessons({
      recurrence: "FREQ=WEEKLY",
      maxOccurrences: 10,
      availableDaysInFuture: 200
    })
    await make("2027-01-12T10:30", [hallA], {}, theo)
    const four = { recurrenceCount: 4 }
    const refused = {
      code: "TAKEN",
      message: "Some of these dates can't be booked. Pick the others, or leave these out."
    }
    expect(await whyNot(book("2027-01-05T10:00", four))).toEqual({
      ...refused,
      paths: [["2027-01-12T10:00:00.000Z"]],
      reasons: [undefined]
    })
    expect(await whyNot(book("2027-01-05T10:00", { ...forSam, ...four }, maya))).toEqual({
      ...refused,
      paths: [["2027-01-12T10:00:00.000Z", hallA]],
      reasons: ["taken"]
    })
    const { events } = await book("2027-01-05T10:00", { ...four, skipTaken: true })
    expect(events.map(({ startTime }) => startTime.getUTCDate())).toEqual([5, 19, 26])
    expect(events.map(({ resourceIds }) => resourceIds)).toEqual([[hallA], [hallA], [hallA]])
    expect((await api.getSeries({ seriesId: events[0]!.seriesId! }, maya)).series.resourceIds).toEqual([hallA])
    const inB = await book("2027-01-05T14:00", { ...forSam, ...four, resourceIds: [hallB] }, maya)
    expect(await uses(inB.events[3]!.id)).toEqual([hallB])
    const over = await book("2027-01-05T11:00", { ...forSam, ...four, allowConflicts: true }, maya)
    expect(over.overlaps).toMatchObject([{ resourceId: hallA, forEventId: over.events[1]!.id }])
    const ids = new Set(over.events.map(({ id }) => id))
    await checkEverything(test, { all: ids, over: ids })
  })

  it("takes few queries for a year of dates with two rooms, and for any change to them", async () => {
    const { test, api, maya, theo, hallA, hallB, addHall, make, book } = await openLessons(
      ({ hallA: a, hallB: b }) => ({
        recurrence: "FREQ=DAILY",
        maxOccurrences: 250,
        availableDaysInFuture: 400,
        resourceIds: [a, b]
      })
    )
    for (let week = 0; week < 5; week += 1) {
      const startTime = new Date(at("2027-01-06T18:00").getTime() + week * 7 * 86_400_000)
      await make("2027-01-06T18:00", [hallA], { startTime } as object, theo)
    }
    const limited = limitQueries(test.database)
    const taken: number[] = []
    const counted = async <Result>(call: () => Promise<Result>) => {
      const answer = await limited(call)
      taken.push(answer.queries)
      return answer
    }
    const year = await counted(async () => book("2027-01-05T10:00", { recurrenceCount: 250 }))
    expect(year.result.events).toHaveLength(250)
    const { booking, events, key } = year.result
    const move = { bookingId: booking.id, eventId: events[30]!.id, key: key!, startTime: at("2027-02-04T15:00") }
    await counted(async () => api.rescheduleBooking(move, guest))
    const made = await counted(async () =>
      make("2027-01-05T12:00", [hallA, hallB], { recurrence: "FREQ=DAILY;COUNT=365" })
    )
    const { seriesId } = made.result
    const hallC = await addHall()
    await counted(async () => api.updateSeries({ seriesId: seriesId!, startTime: at("2027-01-05T13:00") }, maya))
    await counted(async () => api.updateSeries({ seriesId: seriesId!, resourceIds: [hallC] }, maya))
    await counted(async () =>
      api.updateSeries({ seriesId: seriesId!, resourceIds: [hallA, hallC], startTime: at("2027-01-05T14:00") }, maya)
    )
    await counted(async () => api.cancelSeries({ seriesId: seriesId! }, maya))
    expect(Math.max(...taken)).toBeLessThanOrEqual(35)
    expect(test.errors).toEqual([])
  })
})

describe("asking when a room is free", () => {
  const day = { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") }

  it("answers for one, for several, and together with people", async () => {
    const { api, maya, theo, hallA, hallB, addHall, make, free } = await openClub()
    await make("2027-01-05T10:00", [hallA], {}, theo)
    await make("2027-01-05T12:00", [hallB], {}, theo)
    expect(await free([hallA])).toEqual(["08:00-10:00", "11:00-22:00"])
    expect(await free([hallA, hallB])).toEqual(["08:00-10:00", "11:00-12:00", "13:00-22:00"])
    // Maya works from nine to five, and Theo is where his events are.
    expect(await free([hallA], undefined, { userIds: ["maya"] })).toEqual(["09:00-10:00", "11:00-17:00"])
    expect(await free([hallA], undefined, { userIds: ["maya", "theo"], durationMinutes: 120 })).toEqual([
      "13:00-15:00",
      "15:00-17:00"
    ])
    const always = await addHall({ scheduleId: null })
    expect(await free([always])).toEqual(["00:00-00:00"])
    const { slots } = await api.getAvailability({ resourceIds: [hallA], ...day }, maya)
    expect(slots[0]).toEqual({
      startTime: at("2027-01-05T08:00"),
      endTime: at("2027-01-05T10:00"),
      eventTypeId: null,
      seatsLeft: null
    })
  })

  it("is for the members of its organization, and the app's server", async () => {
    const { test, api, maya, hallA, addHall } = await openClub()
    const theirs = await addHall({ orgId: "globex", scheduleId: null })
    const ask = async (input: object, as?: object) => api.getAvailability({ ...day, ...input } as never, as)
    expect((await ask({ resourceIds: [hallA] }, maya)).slots).toHaveLength(1)
    expect((await ask({ resourceIds: [hallA, theirs] })).slots).toHaveLength(1)
    expect(await refusal(ask({ resourceIds: [theirs] }, maya))).toBe("INVALID_INPUT")
    expect(await refusal(ask({ resourceIds: [hallA] }, test.as("gus")))).toBe("INVALID_INPUT")
    expect(await refusal(ask({ resourceIds: [hallA] }, test.as("sam")))).toBe("FORBIDDEN")
    expect(await refusal(ask({ resourceIds: [hallA] }, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(ask({ resourceIds: ["gone"] }))).toBe("INVALID_INPUT")
    expect(await refusal(ask({ resourceIds: [] }))).toBe("INVALID_INPUT")
    expect(await refusal(ask({ resourceIds: [hallA], hostId: "maya" }))).toBe("INVALID_INPUT")
  })
})

describe("two things at one moment", () => {
  it("never give one room to two events", async () => {
    const { test, before } = setupMeanwhile()
    const { api, maya, theo, ada, hallA, hallB, make } = await openClub(test)
    const { event } = await make("2027-01-07T10:00", [hallB])
    const { seriesId } = await make("2027-01-07T12:00", [hallB], { recurrence: "FREQ=DAILY;COUNT=3" })
    const eventTypeId = await openTeam(test, hostedBy("maya"), { resourceIds: [hallA] })
    let day = 11
    const calls: ((time: Date) => Promise<unknown>)[] = [
      async (startTime) => make("", [hallA], { startTime }),
      async (startTime) => make("", [hallA], { startTime, recurrence: "FREQ=DAILY;COUNT=1" }),
      async (startTime) => api.book({ eventTypeId, startTime, ...visitor }, guest),
      async (startTime) => api.updateEvent({ eventId: event.id, startTime, resourceIds: [hallA] }, maya),
      async (startTime) => api.updateSeries({ seriesId: seriesId!, startTime, resourceIds: [hallA] }, maya)
    ]
    for (const call of calls) {
      const startTime = at(`2027-01-${day}T14:00`)
      day += 3
      before("batch", async () => make("", [hallA], { startTime }, theo))
      expect(await refusal(call(startTime))).toBe("TAKEN")
      expect(
        (await api.listEvents({ resourceId: hallA, from: startTime, to: new Date(startTime.getTime() + 1) }, ada))
          .events
      ).toHaveLength(1)
    }
    await checkEverything(test)
  })

  it("never leave something with a room that was deleted, or one without its hours", async () => {
    const { test, before } = setupMeanwhile()
    const { api, maya, ada, hallA, make, addHall, openLocation } = await openClub(test)
    const { event } = await make("2027-01-07T10:00", [hallA])
    const { seriesId } = await make("2027-01-07T12:00", [hallA], { recurrence: "FREQ=DAILY;COUNT=3" })
    const eventTypeId = await openTeam(test, hostedBy("maya"))
    const calls: ((id: string) => Promise<unknown>)[] = [
      async (id) => make("2027-01-20T10:00", [id]),
      async (id) => make("2027-01-20T10:00", [id], { recurrence: "FREQ=DAILY;COUNT=2" }),
      async (id) => api.updateEvent({ eventId: event.id, resourceIds: [id] }, maya),
      async (id) => api.updateSeries({ seriesId: seriesId!, resourceIds: [id] }, maya),
      async (id) => api.createEventType({ title: "Lesson", resourceIds: [id] }, maya),
      async (id) => api.updateEventType({ eventTypeId, resourceIds: [id] }, ada)
    ]
    for (const call of calls) {
      const resourceId = await addHall()
      before("batch", async () => api.deleteResource({ resourceId }))
      expect(await whyNot(call(resourceId))).toMatchObject({ code: "INVALID_INPUT", paths: [["resourceIds"]] })
    }
    for (const call of calls.slice(2)) {
      const resourceId = await addHall()
      before("batch", async () => call(resourceId))
      expect(await refusal(api.deleteResource({ resourceId }))).toBe("CONFLICT")
    }
    const spare = async () => openLocation({ name: "Spare" })
    const scheduleId = await spare()
    before("batch", async () => api.deleteSchedule({ scheduleId }))
    expect(await refusal(api.updateResource({ resourceId: hallA, scheduleId }))).toBe("INVALID_INPUT")
    const other = await spare()
    before("deleteMany", async () => api.updateResource({ resourceId: hallA, scheduleId: other }))
    expect(await refusal(api.deleteSchedule({ scheduleId: other }))).toBe("CONFLICT")
    await checkEverything(test)
  })
})

describe("a room that's been used for years", () => {
  it.skipIf(!isSqlite)("is found by what's on around that time, and so is what someone hosts or is in", async () => {
    const { test, api, ada, maya, hallA, hallB, make } = await openClub()
    const eventTypeId = await openTeam(test, hostedBy("maya"), { resourceIds: [hallA] })
    await make("2027-01-05T10:00", [hallA, hallB])
    await api.book({ eventTypeId, startTime: at("2027-01-05T12:00"), ...visitor }, guest)
    const week = { from: at("2027-01-04T00:00"), to: at("2027-01-11T00:00") }
    const asks: (() => Promise<unknown>)[] = [
      async () => api.getAvailability({ eventTypeId, ...week }, guest),
      async () => api.getAvailability({ resourceIds: [hallA], ...week }),
      async () => api.getAvailability({ resourceIds: [hallA, hallB], ...week }),
      async () => api.listBusyTimes({ resourceIds: [hallA, hallB], ...week }, maya),
      async () => api.listEvents({ resourceId: hallA, ...week }, ada),
      async () => api.listEvents({ resourceId: [hallA, hallB], hostId: "maya", ...week }, maya),
      async () => api.listBookings({ resourceId: hallA, ...week }, ada),
      async () => api.listBookings({ hostId: "maya", ...week }, maya),
      async () => make("2027-01-05T14:00", [hallA])
    ]
    for (const ask of asks) {
      const plans = await plansOf(test.database, ask)
      // Everything a room was ever used for, and everything someone ever had on.
      const isAllThereWas = /eventResource_resourceId_idx|eventAttendee_\w+ \(userId=\?\)/
      expect(plans.filter((plan) => isAllThereWas.test(plan))).toEqual([])
    }
  })
})
