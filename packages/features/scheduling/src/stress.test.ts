// Random teams, hours, time zones and rooms, checked against a second calculation that shares no code with the real one.
import { describe, expect, it, vi } from "vite-plus/test"
import { colleagues, guest, setup, stopTheClock, visitor, type TestApp } from "../test/app.js"
import { modelOf, type ModelEvent, type ModelEventType, type ModelHost, type ModelSchedule } from "../test/model.js"
import { chance, compare, places, someHours, someSchedule } from "../test/random.js"
import { SchedulingError } from "./errors.js"

stopTheClock()

const day = 24 * 60
const team = colleagues.map(({ id }) => id)

/** Compares everything there is to ask about a random team, while it's booked, moved and cancelled at random. */
async function tryOut(seed: number) {
  const random = chance(seed)
  const { near, timeZones } = random.pick(places)
  const began = Date.parse(`${near}:00.000Z`)
  vi.setSystemTime(began)
  const today = Math.floor(began / 60_000)
  const defaults = new Map<string, ModelSchedule>()
  const locations = new Map<string, ModelSchedule>()
  const rooms = new Map<string, ModelSchedule | null>()
  const model = modelOf(today - 12 * day, today + 16 * day, defaults, locations, rooms)
  const test = setup(
    {
      getBusyTimes: () =>
        model.outside.map(({ userId, start, end }) => ({
          userId,
          startTime: new Date(start * 60_000),
          endTime: new Date(end * 60_000)
        }))
    },
    { people: colleagues }
  ) as TestApp
  const { api } = test
  const usual = random.isLikely(0.5) ? someSchedule(random, timeZones, today) : null

  const save = async (userId: string, schedule: ModelSchedule, isDefault: boolean) => {
    const saved = await api.createSchedule({ userId, name: "Hours", isDefault, ...schedule })
    return saved.schedule.id
  }
  for (const userId of team) {
    const schedule = usual && random.isLikely(0.6) ? usual : someSchedule(random, timeZones, today)
    defaults.set(userId, schedule)
    await save(userId, schedule, true)
  }

  /** Somewhere to be, or nowhere in particular. A location has no daily limit. */
  const saveLocation = async (by = random) => {
    if (by.isLikely(0.6)) {
      return { location: null, scheduleId: null }
    }
    const own = someSchedule(by, timeZones, today)
    // Most are open long enough for there to be something left to book.
    const long = by.pick([
      ["06:00", "23:00"],
      ["00:00", "24:00"],
      ["10:20", "21:45"]
    ] as [string, string][])
    const hours = Object.fromEntries(["MO", "TU", "WE", "TH", "FR", "SA", "SU"].map((name) => [name, [long]]))
    const location = { ...own, ...(by.isLikely(0.75) ? { hours } : {}), maxPerDay: null }
    const { schedule } = await api.createSchedule({ userId: null, orgId: "acme", name: "Club", ...location })
    return { location, scheduleId: schedule.id }
  }
  const moveTo = (eventTypeId: string, location: ModelSchedule | null) =>
    location ? locations.set(eventTypeId, location) : locations.delete(eventTypeId)

  // Rooms are of their own chance, so what else happens for a seed stays the same.
  const inRooms = chance(seed + 700_000)
  for (let count = inRooms.isLikely(0.6) ? 1 + inRooms.below(3) : 0; count > 0; count -= 1) {
    const { location, scheduleId } = await saveLocation(inRooms)
    rooms.set((await api.createResource({ orgId: "acme", scheduleId })).resource.id, location)
  }
  /** Up to two of them, or often none. */
  const someRooms = () => (rooms.size === 0 || inRooms.isLikely(0.4) ? [] : inRooms.some([...rooms.keys()], 2).sort())

  const eventTypes: ModelEventType[] = []
  for (let count = 1 + random.below(3); count > 0; count -= 1) {
    const availabilityMethod = random.pick(["collective", "maxAvailability", "maxFairness"] as const)
    const isTogether = availabilityMethod === "collective"
    const hosts: (ModelHost & { scheduleId: string | null })[] = []
    for (const userId of random.some(team, isTogether ? 3 : 5)) {
      const defaultSchedule = defaults.get(userId)!
      const schedule = random.isLikely(0.35) ? someSchedule(random, timeZones, today) : defaultSchedule
      const isFixed = !isTogether && random.isLikely(0.2)
      hosts.push({
        userId,
        schedule,
        defaultSchedule,
        isFixed,
        group: isTogether || isFixed || random.isLikely(0.6) ? null : random.pick(["a", "b"]),
        scheduleId: schedule === defaultSchedule ? null : await save(userId, schedule, false)
      })
    }
    const settings = {
      availabilityMethod,
      durationMinutes: random.pick([15, 25, 30, 45, 60, 90, 200]),
      intervalMinutes: random.isLikely(0.4) ? random.pick([10, 15, 40, 60, 75]) : null,
      bufferBefore: random.isLikely(0.3) ? random.pick([5, 15, 60]) : 0,
      bufferAfter: random.isLikely(0.3) ? random.pick([5, 10, 45]) : 0,
      minimumBookingNotice: random.pick([0, 0, 60, 125, 1440]),
      availableDaysInFuture: random.pick([1, 4, 60, 60, 60]),
      maxPerDay: random.isLikely(0.2) ? 1 + random.below(2) : null,
      hours: random.isLikely(0.25) ? someHours(random) : null,
      requiresConfirmation: random.isLikely(0.4),
      confirmWithin: random.pick([null, 30, 90, 600])
    }
    const { location, scheduleId: there } = await saveLocation()
    const resourceIds = someRooms()
    const { eventType } = await api.createEventType({
      title: "Demo",
      resourceIds,
      isPublic: true,
      orgId: "acme",
      scheduleId: there,
      ...settings,
      hosts: hosts.map(({ userId, isFixed, group, scheduleId }) => ({ userId, isFixed, group, scheduleId }))
    })
    eventTypes.push({ id: eventType.id, ...settings, hosts, rooms: resourceIds })
    moveTo(eventType.id, location)
  }

  const booked: { event: ModelEvent; bookingId: string; eventId: string; key: string }[] = []
  const counts = { booked: 0, moved: 0, shown: 0, answered: 0, ranOut: 0, inRooms: 0, noRoom: 0 }
  /** Whether a request ran out and nothing has saved that yet. Until then its hosts still had a turn with it. */
  let isBehind = false
  const startsOf = (slots: readonly { startTime: Date }[]) => slots.map(({ startTime }) => startTime.toISOString())
  const texts = (starts: readonly number[]) => starts.map((start) => new Date(start * 60_000).toISOString())
  const between = ([from, to]: readonly [number, number]) => ({
    from: new Date(from * 60_000),
    to: new Date(to * 60_000)
  })
  /** From a few hours to a few days, at a minute nobody would think of. */
  const someTime = (): [number, number] => {
    const from = today - 600 + random.below(6 * day)
    return [from, from + 30 + random.below(random.pick([600, 2 * day, 3 * day]))]
  }

  for (let step = 0; step < 20; step += 1) {
    vi.setSystemTime(Date.now() + 1000 + random.below(3) * 3_600_000)
    const now = Date.now()
    const about = `seed ${seed}, step ${step}`
    for (const gone of booked.filter(({ event }) => event.answerBy !== null && event.answerBy <= now)) {
      model.events.splice(model.events.indexOf(gone.event), 1)
      booked.splice(booked.indexOf(gone), 1)
      counts.ranOut += 1
      isBehind = true
    }
    if (random.isLikely(0.6)) {
      await test.app.deliverEvents()
      isBehind = false
    }
    const waiting = booked.filter(({ event }) => event.answerBy !== null)
    if (waiting.length > 0 && random.isLikely(0.4)) {
      const { event, bookingId } = random.pick(waiting)
      const { booking } = await api.getBooking({ bookingId })
      const status = random.isLikely(0.7) ? "confirmed" : "declined"
      await api.answerRequest({ bookingId, requestId: booking.requestId!, status })
      counts.answered += 1
      if (status === "declined") {
        model.events.splice(model.events.indexOf(event), 1)
        booked.splice(
          booked.findIndex((one) => one.event === event),
          1
        )
      }
      event.answerBy = null
    }
    /** When a request that's made now ends by itself. */
    const answerByOf = ({ requiresConfirmation, confirmWithin }: ModelEventType, start: number) =>
      requiresConfirmation ? Math.min(start * 60_000, now + (confirmWithin ?? Infinity) * 60_000) : null

    const eventType = random.pick(eventTypes)
    const asked = someTime()

    const bookedBy = random.isLikely(0.25) ? random.pick(team) : null
    const isStaff = eventType.hosts.some(({ userId }) => userId === bookedBy)
    const asker = bookedBy ? test.as(bookedBy) : guest
    // A host can book something into other rooms.
    const other = isStaff && rooms.size > 0 && inRooms.isLikely(0.4) ? someRooms() : undefined
    const asking = { now, isStaff, rooms: other }
    const inOther = other ? { resourceIds: other } : {}
    const { slots } = await api.getAvailability({ eventTypeId: eventType.id, ...between(asked), ...inOther }, asker)
    if (!isBehind || eventType.availabilityMethod !== "maxFairness") {
      compare(`${about}: open times`, startsOf(slots), texts(model.shownStarts(eventType, asked, asking)))
    }
    counts.shown += slots.length

    if (random.isLikely(0.3)) {
      const people = random.some(team, 3)
      const free = await api.getAvailability({ userIds: people, ...between(asked) })
      compare(
        `${about}: when ${people.join(" and ")} are free`,
        free.slots.map(({ startTime, endTime }) => [startTime, endTime]),
        model.sharedTimes(people, asked).map(({ start, end }) => [new Date(start * 60_000), new Date(end * 60_000)])
      )
    }

    if (rooms.size > 0 && inRooms.isLikely(0.4)) {
      const people = inRooms.isLikely(0.5) ? inRooms.some(team, 2) : []
      const resourceIds = inRooms.some([...rooms.keys()], 2)
      const who = people.length > 0 ? { userIds: people } : {}
      const free = await api.getAvailability({ ...who, resourceIds, ...between(asked) })
      compare(
        `${about}: when ${resourceIds.length} rooms and ${people.join(" and ")} are free`,
        free.slots.map(({ startTime, endTime }) => [startTime, endTime]),
        model
          .sharedTimes(people, asked, resourceIds)
          .map(({ start, end }) => [new Date(start * 60_000), new Date(end * 60_000)])
      )
    }
    // Something of someone else's, which needs its rooms and doesn't mind what its host has on.
    if (rooms.size > 0 && inRooms.isLikely(0.35)) {
      const start = Math.max(Math.floor(now / 60_000) + 1, asked[0] + inRooms.below(asked[1] - asked[0]))
      const durationMinutes = inRooms.pick([30, 60, 300])
      const resourceIds = inRooms.some([...rooms.keys()], 2)
      const free = model.sharedTimes([], [start, start + durationMinutes], resourceIds)
      const isOpen = free.length === 1 && free[0]!.end - free[0]!.start === durationMinutes
      const startTime = new Date(start * 60_000)
      const made = await api
        .createEvent({ title: "Social", startTime, durationMinutes, resourceIds }, test.as("priya"))
        .catch((error: unknown) => {
          if (error instanceof SchedulingError && error.code === "TAKEN") {
            return null
          }
          throw error
        })
      compare(`${about}: whether its rooms are free`, [made !== null], [isOpen])
      counts[made ? "inRooms" : "noRoom"] += 1
      if (made) {
        const shape = { ...eventTypes[0]!, id: "", durationMinutes, bufferBefore: 0, bufferAfter: 0 }
        const hosts = new Map([["priya", now]])
        model.events.push({ eventType: shape, hosts, bookedBy: null, start, answerBy: null, rooms: resourceIds })
      }
    }

    if (random.isLikely(0.15)) {
      const start = asked[0]
      model.outside.push({ userId: random.pick(team), start, end: start + 20 + random.below(300) })
    }

    const ahead = booked.filter(({ event }) => event.start * 60_000 > now)
    const moving = ahead.length > 0 && random.isLikely(0.35) ? random.pick(ahead) : null
    if (random.isLikely(0.1)) {
      const settings = {
        durationMinutes: random.pick([20, 45, 60]),
        bufferAfter: random.pick([0, 15]),
        maxPerDay: random.pick([null, 2]),
        hours: random.isLikely(0.3) ? someHours(random) : null
      }
      const { location, scheduleId } = await saveLocation()
      const resourceIds = someRooms()
      await api.updateEventType({ eventTypeId: eventType.id, scheduleId, resourceIds, ...settings })
      eventTypes.splice(eventTypes.indexOf(eventType), 1, { ...eventType, ...settings, rooms: resourceIds })
      moveTo(eventType.id, location)
      continue
    }
    // The app's own server can put anyone on an event, and move it over anything.
    if (moving && random.isLikely(0.25)) {
      const { event, eventId } = moving
      const start = Math.max(Math.floor(now / 60_000) + 1, asked[0])
      const hosts = random.some(team, 3)
      await api.updateEvent({
        eventId,
        startTime: new Date(start * 60_000),
        hosts: hosts.map((userId) => ({ userId })),
        resourceIds: (event.rooms = someRooms()),
        allowConflicts: true
      })
      event.answerBy = start === event.start ? event.answerBy : null
      event.start = start
      event.hosts = new Map(hosts.map((userId) => [userId, event.hosts.get(userId) ?? now]))
      continue
    }
    if (moving && random.isLikely(0.4)) {
      await (random.isLikely(0.5)
        ? api.cancelBooking({ bookingId: moving.bookingId })
        : api.cancelEvent({ eventId: moving.eventId }))
      model.events.splice(model.events.indexOf(moving.event), 1)
      booked.splice(booked.indexOf(moving), 1)
      continue
    }

    const mover = moving?.event.bookedBy
    const open = moving
      ? model.startsToMove(moving.event, asked, { now, isStaff: moving.event.hosts.has(mover ?? "") })
      : model.openStarts(eventType, asked, asking)
    if (moving) {
      const { slots: toMove } = await api.getAvailability(
        { eventTypeId: moving.event.eventType.id, bookingId: moving.bookingId, key: moving.key, ...between(asked) },
        mover ? test.as(mover) : guest
      )
      compare(`${about}: where it can move`, startsOf(toMove), texts(open))
    }

    // Any minute that isn't open has to be refused, and any that is has to work.
    const start =
      open.length > 0 && random.isLikely(0.75) ? random.pick(open) : asked[0] + random.below(asked[1] - asked[0])
    const startTime = new Date(start * 60_000)
    const result = await (
      moving
        ? api.rescheduleBooking(
            { bookingId: moving.bookingId, eventId: moving.eventId, key: moving.key, startTime },
            mover ? test.as(mover) : guest
          )
        : api.book({ eventTypeId: eventType.id, startTime, ...inOther, ...(bookedBy ? {} : visitor) }, asker)
    ).catch((error: unknown) => {
      if (error instanceof SchedulingError && ["TAKEN", "CLOSED"].includes(error.code)) {
        return null
      }
      throw error
    })
    compare(`${about}: ${startTime.toISOString()} works`, [result !== null], [open.includes(start)])
    if (!result) {
      continue
    }
    const [event] = result.events
    const hosts = event!.hosts.map(({ userId }) => userId!)
    if (moving) {
      compare(`${about}: who hosts it still`, hosts.sort(), [...moving.event.hosts.keys()].sort())
      if (start !== moving.event.start) {
        moving.event.answerBy = moving.event.hosts.has(mover ?? "") ? null : answerByOf(moving.event.eventType, start)
      }
      moving.event.start = start
      counts.moved += 1
    } else {
      const wanted = model.hostsFor(eventType, start, asking)
      if (!isBehind) {
        compare(`${about}: whose turn it is`, hosts.sort(), wanted.sort())
      }
      const answerBy = answerByOf(eventType, start)
      const uses = other ?? eventType.rooms ?? []
      compare(`${about}: what it uses`, event!.resourceIds, uses)
      const by = new Map(hosts.map((userId) => [userId, now]))
      const made = { eventType, hosts: by, bookedBy, start, answerBy, rooms: uses }
      model.events.push(made)
      const { keys } = await api.getBookingKeys({ bookingIds: [result.booking.id] })
      booked.push({ event: made, bookingId: result.booking.id, eventId: event!.id, key: keys[result.booking.id]! })
      counts.booked += 1
    }
    const shown = booked.find(({ eventId }) => eventId === event!.id)!.event.answerBy
    compare(`${about}: until when it waits`, [event!.answerBy?.getTime() ?? null], [shown])
  }
  compare(`seed ${seed}: errors`, test.errors, [])
  return counts
}

describe("random teams", () => {
  // `SEEDS=500 FIRST=1000 vp test run src/stress.test.ts` tries others.
  const [first, seeds] = [Number(process.env["FIRST"] ?? 1), Number(process.env["SEEDS"] ?? 60)]

  it("are open, picked, moved and freed just as a second calculation says", async () => {
    const totals = { booked: 0, moved: 0, shown: 0, answered: 0, ranOut: 0, inRooms: 0, noRoom: 0 }
    const failures: string[] = []
    for (let seed = first; seed < first + seeds; seed += 1) {
      try {
        const counts = await tryOut(seed)
        for (const name of Object.keys(totals) as (keyof typeof totals)[]) {
          totals[name] += counts[name]
        }
      } catch (error) {
        const { message, issues } = error as Error & { issues?: unknown }
        failures.push(`seed ${seed}: ${message} ${issues ? JSON.stringify(issues) : ""}`)
      }
    }
    expect(failures).toEqual([])
    // Enough has to happen for this to say anything.
    expect(totals.booked).toBeGreaterThan(seeds)
    expect(totals.shown).toBeGreaterThan(20 * seeds)
    expect(Math.min(totals.moved, totals.answered, totals.ranOut)).toBeGreaterThan(seeds / 5)
    expect(Math.min(totals.inRooms, totals.noRoom)).toBeGreaterThan(seeds / 5)
  }, 600_000)
})
