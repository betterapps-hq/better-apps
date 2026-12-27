// Random group events and times with seats: people sign up, are asked along, answer, move and leave, and hosts change
// what's planned. Everything is checked against a second calculation that shares no code with the real one.
import { describe, expect, it, vi } from "vite-plus/test"
import { colleagues, everyDay, guest, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { modelOf, type ModelEvent, type ModelEventType, type ModelSchedule } from "../test/model.js"
import { chance, compare, places, seedsFor, someHours, someSchedule } from "../test/random.js"
import { SchedulingError } from "./errors.js"

stopTheClock()

const day = 24 * 60
const team = colleagues.map(({ id }) => id)
const mostPeople = 1000

type Person = {
  bookingId: string
  key: string
  email: string
  userId: string | null
  isInvited: boolean
  status: "confirmed" | "pending" | "invited"
  /** When a request is over unless a host confirms it, in milliseconds. */
  answerBy: number | null
}

type Meeting = ModelEvent & {
  id: string
  /** Its event type, or `null` when a host made it. */
  typeId: string | null
  capacity: number | null
  timeZone: string
  people: Person[]
  isCancelled: boolean
}

type SeatedType = ModelEventType & { capacity: number | null }

const refusals = ["TAKEN", "CLOSED", "FULL", "CONFLICT"]

/** What a call returns, or the code it's refused with. */
async function outcome<Result>(call: Promise<Result>): Promise<{ result: Result | null; code: string }> {
  return call.then(
    (result) => ({ result, code: "ok" }),
    (error: unknown) => {
      if (error instanceof SchedulingError && refusals.includes(error.code)) {
        return { result: null, code: error.code }
      }
      throw error
    }
  )
}

const isIn = ({ status }: Person) => status !== "invited"
const takenOf = ({ people }: Meeting) => people.filter(isIn).length
const bookedOf = ({ people }: Meeting) => people.filter((person) => !person.isInvited)
const seatsOf = (meeting: Meeting) =>
  Math.max(0, (meeting.capacity ?? (meeting.typeId === null ? mostPeople : 0)) - takenOf(meeting))
const hasUser = (meeting: Meeting, userId: string | null) =>
  userId !== null && meeting.people.some((person) => person.userId === userId)
const isSame = (one: Person, { userId, email }: Person) =>
  (userId !== null && one.userId === userId) || one.email === email
/** Whether someone's in it already, with their account or their address. */
const hasPerson = (meeting: Meeting, person: Person) => meeting.people.some((one) => isSame(one, person))
const hasSameHosts = (a: Meeting, b: Meeting) =>
  a.hosts.size === b.hosts.size && [...a.hosts.keys()].every((userId) => b.hosts.has(userId))

async function tryOut(seed: number, counts: Record<string, number>) {
  const random = chance(seed)
  const { near, timeZones } = random.pick(places)
  const began = Date.parse(`${near}:00.000Z`)
  vi.setSystemTime(began)
  const today = Math.floor(began / 60_000)
  const defaults = new Map<string, ModelSchedule>()
  const rooms = new Map<string, ModelSchedule | null>()
  const model = modelOf(today - 12 * day, today + 16 * day, defaults, new Map(), rooms)
  const test = setup({}, { people: colleagues }) as TestApp
  const { api } = test
  const count = (name: string) => void (counts[name] = (counts[name] ?? 0) + 1)

  for (const userId of team) {
    const schedule = someSchedule(random, timeZones, today)
    const { schedule: saved } = await api.createSchedule({ userId, name: "Hours", isDefault: true, ...schedule })
    defaults.set(saved.userId ?? userId, schedule)
  }

  // Rooms are of their own chance, so what else happens for a seed stays the same. One has long hours of its own.
  const inRooms = chance(seed + 700_000)
  if (inRooms.isLikely(0.6)) {
    const own = {
      timeZone: inRooms.pick(timeZones),
      hours: everyDay(["06:00", "22:00"]),
      overrides: [],
      maxPerDay: null
    }
    const { schedule } = await api.createSchedule({ userId: null, orgId: "acme", name: "Club", ...own })
    rooms.set((await api.createResource({ orgId: "acme" })).resource.id, null)
    rooms.set((await api.createResource({ orgId: "acme", scheduleId: schedule.id })).resource.id, own)
  }
  const someRooms = () => (rooms.size === 0 || inRooms.isLikely(0.3) ? [] : inRooms.some([...rooms.keys()], 2).sort())

  const eventTypes: SeatedType[] = []
  for (let made = 1 + random.below(2); made > 0; made -= 1) {
    const availabilityMethod = random.pick(["collective", "maxAvailability", "maxFairness"] as const)
    const userIds = random.some(team, availabilityMethod === "collective" ? 2 : 3)
    const settings = {
      availabilityMethod,
      capacity: random.pick([null, 1, 2, 3, 3, 4]),
      durationMinutes: random.pick([30, 45, 60, 200]),
      intervalMinutes: random.isLikely(0.3) ? random.pick([15, 40]) : null,
      bufferBefore: random.isLikely(0.2) ? 15 : 0,
      bufferAfter: random.isLikely(0.2) ? 10 : 0,
      minimumBookingNotice: random.pick([0, 0, 60, 1440]),
      availableDaysInFuture: random.pick([2, 60, 60]),
      maxPerDay: random.isLikely(0.2) ? 1 + random.below(2) : null,
      hours: random.isLikely(0.15) ? someHours(random) : null,
      requiresConfirmation: random.isLikely(0.35),
      confirmWithin: random.pick([null, 90, 600])
    }
    const resourceIds = someRooms()
    const { eventType } = await api.createEventType({
      title: "Open mat",
      resourceIds,
      isPublic: true,
      orgId: "acme",
      ...settings,
      hosts: userIds.map((userId) => ({ userId }))
    })
    const hosts = userIds.map((userId) => {
      const schedule = defaults.get(userId)!
      return { userId, schedule, defaultSchedule: schedule, isFixed: false, group: null }
    })
    eventTypes.push({ id: eventType.id, ...settings, hosts, rooms: resourceIds })
  }

  // Oldest first.
  const meetings: Meeting[] = []
  let guests = 0
  /** Whether something ran out and nothing has saved that yet. Until then its hosts still had a turn with it. */
  let isBehind = false
  const between = ([from, to]: readonly [number, number]) => ({
    from: new Date(from * 60_000),
    to: new Date(to * 60_000)
  })
  const callerOf = (userId: string | null) => (userId ? test.as(userId) : guest)
  const typed = () => {
    guests += 1
    return { name: `Guest ${guests}`, email: `guest${guests}@client.test` }
  }
  const keyOf = async (bookingId: string) => (await api.getBookingKeys({ bookingIds: [bookingId] })).keys[bookingId]!

  /** Takes an event off the calendar of the model. */
  const end = (meeting: Meeting) => {
    const index = model.events.indexOf(meeting)
    if (index >= 0) {
      model.events.splice(index, 1)
    }
  }
  /** Ends an event that nobody has booked any more, and works out how long its time is held. */
  const settle = (meeting: Meeting) => {
    const booked = bookedOf(meeting)
    if (meeting.typeId !== null && booked.length === 0) {
      meeting.people = []
      meeting.isCancelled = true
      end(meeting)
    }
    const isKept = meeting.typeId === null || booked.some(({ status }) => status === "confirmed")
    meeting.answerBy = isKept ? null : Math.max(0, ...booked.map(({ answerBy }) => answerBy ?? 0)) || null
  }
  const answerByOf = ({ eventType, start }: ModelEvent, now: number) =>
    Math.min(start * 60_000, now + (eventType.confirmWithin ?? Infinity) * 60_000)
  const add = (meeting: Omit<Meeting, "hasPlace" | "isCancelled" | "answerBy" | "bookedBy">): Meeting => {
    const made: Meeting = {
      ...meeting,
      bookedBy: null,
      answerBy: null,
      isCancelled: false,
      hasPlace: (userId) => made.people.some((person) => person.userId === userId && isIn(person))
    }
    meetings.push(made)
    model.events.push(made)
    return made
  }

  for (let step = 0; step < 25; step += 1) {
    vi.setSystemTime(Date.now() + 1000 + random.below(3) * 3_600_000)
    const now = Date.now()
    const minuteNow = Math.floor(now / 60_000)
    const about = `seed ${seed}, step ${step}`
    for (const meeting of meetings) {
      const left = meeting.people.filter(({ answerBy }) => answerBy === null || answerBy > now)
      if (left.length < meeting.people.length) {
        count("ranOut")
        isBehind = true
        meeting.people = left
        settle(meeting)
      }
    }
    if (random.isLikely(0.6)) {
      await test.app.deliverEvents()
      isBehind = false
    }
    const alive = meetings.filter(({ isCancelled, start }) => !isCancelled && start * 60_000 > now)
    const from = today - 600 + random.below(5 * day)
    const someTime: [number, number] = [from, from + 60 + random.below(2 * day)]
    /** Usually around something that's there, since that's where people meet. */
    const near = (these: readonly Meeting[]): [number, number] => {
      if (these.length === 0 || random.isLikely(0.4)) {
        return someTime
      }
      const start = random.pick(these).start - random.below(300)
      return [start, start + 301 + random.below(600)]
    }
    const action = random.below(100)

    /** Looks at a time, and books it or is refused as the model says. */
    const book = async () => {
      const eventType = random.pick(eventTypes)
      const userId = random.isLikely(0.4) ? random.pick(team) : null
      const isStaff = eventType.hosts.some((host) => host.userId === userId)
      const others = userId && random.isLikely(0.4) ? random.some(team, 2).filter((other) => other !== userId) : []
      const asking = { now, isStaff }
      const seats = 1 + others.length
      const asked = near(alive.filter(({ typeId }) => typeId === eventType.id))
      const sharedAt = (start: number) =>
        meetings.filter(
          (meeting) =>
            !meeting.isCancelled &&
            meeting.typeId === eventType.id &&
            meeting.capacity !== null &&
            meeting.start === start &&
            model.isInWindow(meeting, meeting.timeZone, asking)
        )
      const canCome = (userIds: string[], start: number, end = start + eventType.durationMinutes) =>
        userIds.length === 0 ||
        model.sharedTimes(userIds, [start, end]).some((free) => free.start === start && free.end === end)
      const areFree = (start: number, there?: Meeting) =>
        canCome(
          others.filter((other) => !there?.hosts.has(other)),
          start
        )
      // Whoever hosts it takes no seat in it.
      const hasSeats = (there: Meeting) =>
        seatsOf(there) >= 1 + others.filter((other) => !there.hosts.has(other)).length
      const always = model.alwaysHosting(eventType)
      const fitsNew = (eventType.capacity ?? Infinity) >= 1 + others.filter((other) => !always.includes(other)).length
      const roomyAt = (start: number) => {
        const open = sharedAt(start).filter(hasSeats)
        return open.find((there) => areFree(start, there)) ?? open[0]
      }
      const people = others.length > 0 ? { attendeeIds: others } : {}
      const { slots } = await api.getAvailability(
        { eventTypeId: eventType.id, ...between(asked), ...people },
        callerOf(userId)
      )
      const expected = new Map<number, number>()
      const shared = meetings.filter(({ start }) => start >= asked[0] && start < asked[1])
      for (const { start } of shared) {
        const roomy = roomyAt(start)
        if (roomy && areFree(start, roomy)) {
          expected.set(start, seatsOf(roomy))
        }
      }
      if (fitsNew) {
        for (const start of model.shownStarts(eventType, asked, asking).filter((one) => areFree(one))) {
          expected.set(start, expected.get(start) ?? eventType.capacity ?? 1)
        }
      }
      const shown = [...expected].sort(([a], [b]) => a - b)
      if (!isBehind || eventType.availabilityMethod !== "maxFairness") {
        compare(
          `${about}: open times`,
          slots.map(({ startTime, seatsLeft }) => [startTime.getTime() / 60_000, seatsLeft]),
          shown
        )
      }
      counts["shown"] = (counts["shown"] ?? 0) + shown.length

      const likely = [
        ...shown.map(([start]) => start),
        ...shared.map(({ start }) => start),
        ...shared.map(({ start }) => start)
      ]
      const start =
        likely.length > 0 && random.isLikely(0.9) ? random.pick(likely) : asked[0] + random.below(asked[1] - asked[0])
      const there = sharedAt(start)
      const mine = there.find((meeting) => hasUser(meeting, userId))
      const roomy = roomyAt(start)
      const isOpen = model.openStarts(eventType, [start, start + 1], asking).length > 0
      const own = mine?.people.find((person) => person.userId === userId)
      const isFree = areFree(start, roomy)
      // Those who were asked to the one they're in get their place there.
      const asks = mine?.people.filter((one) => others.includes(one.userId ?? "") && one.status === "invited") ?? []
      const invited = asks.map((one) => one.userId).filter((one) => one !== null)
      const isAhead = start * 60_000 > now
      const whatShouldHappen = (): string[] => {
        if (!isAhead) {
          return ["CLOSED"]
        }
        if (mine && others.some((other) => !hasUser(mine, other) && !mine.hosts.has(other))) {
          return ["CONFLICT"]
        }
        if (mine) {
          if (!canCome(invited, start)) {
            return ["TAKEN"]
          }
          const needed = asks.length + Number(own?.status === "invited")
          return seatsOf(mine) < needed ? ["FULL"] : ["ok"]
        }
        if (!roomy && !fitsNew) {
          return ["FULL"]
        }
        if (roomy || isOpen) {
          return [isFree ? "ok" : "TAKEN"]
        }
        return there.length > 0 ? ["FULL"] : ["TAKEN", "CLOSED"]
      }
      const wanted = whatShouldHappen()
      const { result, code } = await outcome(
        api.book(
          { eventTypeId: eventType.id, startTime: new Date(start * 60_000), ...people, ...(userId ? {} : typed()) },
          callerOf(userId)
        )
      )
      if (!wanted.includes(code)) {
        compare(`${about}: ${new Date(start * 60_000).toISOString()} for ${seats}`, [code], wanted)
      }
      count(`book ${code}`)
      if (!result) {
        return
      }
      const [event] = result.events
      if (mine && own) {
        compare(`${about}: keeps their place`, [result.booking.id, event!.id], [own.bookingId, mine.id])
        own.status = own.status === "invited" ? "confirmed" : own.status
        asks.forEach((one) => (one.status = "confirmed"))
        return
      }
      const hosts = event!.hosts.map(({ userId: hostId }) => hostId!)
      if (roomy) {
        compare(`${about}: joins the first with seats`, [event!.id], [roomy.id])
      } else if (!isBehind) {
        compare(`${about}: whose turn it is`, hosts.sort(), model.hostsFor(eventType, start, asking).sort())
      }
      const joined =
        roomy ??
        add({
          id: event!.id,
          typeId: eventType.id,
          capacity: eventType.capacity,
          eventType,
          timeZone: event!.timeZone,
          hosts: new Map(hosts.map((hostId) => [hostId, now])),
          start,
          // The app's own server, since whoever books isn't told.
          rooms: (await api.getEvent({ eventId: event!.id })).event.resourceIds,
          people: []
        })
      const isRequest = eventType.requiresConfirmation
      joined.people.push({
        bookingId: result.booking.id,
        key: await keyOf(result.booking.id),
        email: result.booking.email!,
        userId,
        isInvited: false,
        status: isRequest ? "pending" : "confirmed",
        answerBy: isRequest ? answerByOf(joined, now) : null
      })
      // Whoever is asked along has a booking of their own, and one who was invited before keeps that.
      const { attendees } = await api.listAttendees({ eventId: joined.id, limit: 100 })
      for (const other of others.filter((one) => !joined.hosts.has(one))) {
        const before = joined.people.find((person) => person.userId === other)
        if (before) {
          before.status = "confirmed"
          continue
        }
        const found = attendees.find((attendee) => attendee.userId === other)
        const bookingId = found?.bookingId ?? "missing"
        const key = found ? await keyOf(bookingId) : ""
        const email = `${other}@acme.test`
        joined.people.push({
          bookingId,
          key,
          email,
          userId: other,
          isInvited: true,
          status: "confirmed",
          answerBy: null
        })
        count("along")
      }
      settle(joined)
    }

    /** A host puts a group event on the calendar, over anything. */
    const makeGroupEvent = async () => {
      const hosts = random.some(team, 2)
      const start = Math.max(minuteNow + 1, someTime[0])
      const capacity = random.pick([null, 1, 2, 4])
      const durationMinutes = random.pick([45, 60, 120])
      const requiresConfirmation = random.isLikely(0.25)
      const resourceIds = someRooms()
      const { event } = await api.createEvent({
        title: "Class",
        resourceIds,
        allowConflicts: true,
        orgId: "acme",
        isPublic: true,
        startTime: new Date(start * 60_000),
        hosts: hosts.map((userId) => ({ userId })),
        capacity,
        durationMinutes,
        requiresConfirmation,
        confirmWithin: 600
      })
      const eventType = {
        ...eventTypes[0]!,
        id: "",
        durationMinutes,
        requiresConfirmation,
        confirmWithin: 600,
        bufferBefore: 0,
        bufferAfter: 0,
        minimumBookingNotice: 0,
        availableDaysInFuture: Infinity
      }
      add({
        id: event.id,
        typeId: null,
        capacity,
        eventType,
        timeZone: event.timeZone,
        hosts: new Map(hosts.map((userId) => [userId, now])),
        start,
        rooms: resourceIds,
        people: []
      })
      count("group event")
    }

    const signUp = async (meeting: Meeting) => {
      const userId = random.isLikely(0.4) ? random.pick(team) : null
      const own = userId ? meeting.people.find((person) => person.userId === userId) : undefined
      const isThere = own !== undefined && own.status !== "invited"
      const wanted = isThere || seatsOf(meeting) > 0 ? "ok" : "FULL"
      const { result, code } = await outcome(
        api.book({ eventId: meeting.id, ...(userId ? {} : typed()) }, callerOf(userId))
      )
      compare(`${about}: signs up`, [code], [wanted])
      count(`sign up ${code}`)
      if (!result) {
        return
      }
      if (own) {
        compare(`${about}: keeps their place in a group event`, [result.booking.id], [own.bookingId])
        own.status = own.status === "invited" ? "confirmed" : own.status
        return
      }
      const isRequest = meeting.eventType.requiresConfirmation
      const { id: bookingId, email } = result.booking
      meeting.people.push({
        bookingId,
        key: await keyOf(bookingId),
        email: email!,
        userId,
        isInvited: false,
        status: isRequest ? "pending" : "confirmed",
        answerBy: isRequest ? answerByOf(meeting, now) : null
      })
    }

    const invite = async (meeting: Meeting) => {
      const members = random.isLikely(0.6) ? random.some(team, 2) : []
      const known = meeting.people.length > 0 && random.isLikely(0.3) ? [random.pick(meeting.people).email] : []
      const emails = [typed().email, ...known]
      const people = [...members.map((userId) => ({ userId })), ...emails.map((email) => ({ email }))]
      const { bookings } = await api.invite({ eventId: meeting.id, people })
      const isNew = (email: string) =>
        !meeting.people.some((person) => person.email === email) &&
        !members.some((userId) => email === `${userId}@acme.test`) &&
        ![...meeting.hosts.keys()].some((userId) => email === `${userId}@acme.test`)
      const wanted = [
        ...members
          .filter((userId) => !hasUser(meeting, userId) && !meeting.hosts.has(userId))
          .map((id) => `${id}@acme.test`),
        ...emails.filter(isNew)
      ]
      compare(
        `${about}: who's asked`,
        bookings.map(({ email }) => email),
        wanted
      )
      for (const { id: bookingId, email, userId } of bookings) {
        const key = await keyOf(bookingId)
        meeting.people.push({
          bookingId,
          key,
          email: email!,
          userId,
          isInvited: true,
          status: "invited",
          answerBy: null
        })
      }
      count("invite")
    }

    const answer = async (meeting: Meeting) => {
      const invited = meeting.people.filter(({ isInvited }) => isInvited)
      if (invited.length === 0) {
        return
      }
      const person = random.pick(invited)
      const said = random.pick(["yes", "yes", "no", "maybe"] as const)
      const most = meeting.capacity ?? mostPeople
      const isFull = said === "yes" && person.status === "invited" && takenOf(meeting) >= most
      const { code } = await outcome(
        api.answerInvitation({ bookingId: person.bookingId, key: person.key, answer: said }, guest)
      )
      compare(`${about}: answers ${said}`, [code], [isFull ? "FULL" : "ok"])
      count(`answer ${code}`)
      if (code === "ok") {
        person.status = said === "yes" ? "confirmed" : "invited"
      }
    }

    const decide = async (meeting: Meeting) => {
      const waiting = meeting.people.filter(({ status }) => status === "pending")
      if (waiting.length === 0) {
        return
      }
      const person = random.pick(waiting)
      const { booking } = await api.getBooking({ bookingId: person.bookingId })
      const status = random.isLikely(0.6) ? "confirmed" : "declined"
      await api.answerRequest({ bookingId: person.bookingId, requestId: booking.requestId!, status })
      count(status)
      if (status === "confirmed") {
        person.status = "confirmed"
        person.answerBy = null
      } else {
        meeting.people = meeting.people.filter((one) => one !== person)
      }
      settle(meeting)
    }

    const leave = async (meeting: Meeting) => {
      if (meeting.people.length === 0) {
        return
      }
      const { bookingId, key } = random.pick(meeting.people)
      await api.cancelBooking({ bookingId, key }, guest)
      count("leave")
      meeting.people = meeting.people.filter((person) => person.bookingId !== bookingId)
      settle(meeting)
    }

    const change = async (meeting: Meeting) => {
      const kind = random.below(4)
      const eventId = meeting.id
      if (kind === 0) {
        await api.cancelEvent({ eventId })
        // Whoever still waited never had a place, so they don't get one when it comes back.
        meeting.people = meeting.people.filter(({ status }) => status !== "pending")
        meeting.isCancelled = true
        end(meeting)
        count("cancelled")
        return
      }
      if (kind === 1 && (meeting.capacity !== null || meeting.typeId === null)) {
        meeting.capacity = random.pick([1, 2, 3, 5])
        await api.updateEvent({ eventId, capacity: meeting.capacity })
        count("capacity")
        return
      }
      const start = Math.max(minuteNow + 1, someTime[0])
      const others = team.filter((userId) => !hasUser(meeting, userId))
      const hosts = random.isLikely(0.5) ? [...meeting.hosts.keys()] : random.some(others, 2)
      if (hosts.length === 0) {
        return
      }
      await api.updateEvent({
        eventId,
        startTime: new Date(start * 60_000),
        hosts: hosts.map((userId) => ({ userId })),
        allowConflicts: true
      })
      if (start !== meeting.start) {
        meeting.people.forEach((person) => {
          person.status = person.status === "pending" ? "confirmed" : person.status
          person.answerBy = null
        })
      }
      meeting.start = start
      meeting.hosts = new Map(hosts.map((userId) => [userId, meeting.hosts.get(userId) ?? now]))
      settle(meeting)
      count("changed")
    }

    const bringBack = async () => {
      const gone = meetings.filter(({ isCancelled, start }) => isCancelled && start * 60_000 > now)
      if (gone.length === 0) {
        return
      }
      const meeting = random.pick(gone)
      // Its rooms have to be free, unless whoever brings it back says otherwise.
      const allowConflicts = inRooms.isLikely(0.5)
      const [from, to] = [meeting.start, meeting.start + meeting.eventType.durationMinutes]
      const [free] = model.sharedTimes([], [from, to], meeting.rooms)
      const isFree = allowConflicts || (free?.start === from && free.end === to)
      const { code } = await outcome(api.updateEvent({ eventId: meeting.id, status: "scheduled", allowConflicts }))
      const isWanted = meeting.typeId === null || bookedOf(meeting).length > 0
      const wanted = isFree ? "ok" : "TAKEN"
      compare(`${about}: comes back`, [code], [isWanted ? wanted : "CONFLICT"])
      count(`back ${code}`)
      if (code !== "ok") {
        return
      }
      meeting.people.forEach((person) => {
        person.status = person.status === "pending" ? "confirmed" : person.status
        person.answerBy = null
      })
      meeting.isCancelled = false
      meeting.hosts = new Map([...meeting.hosts.keys()].map((userId) => [userId, now]))
      model.events.push(meeting)
      settle(meeting)
    }

    const move = async (meeting: Meeting) => {
      const booked = bookedOf(meeting)
      if (meeting.typeId === null || booked.length === 0) {
        return
      }
      const person = random.pick(booked)
      const isStaff = meeting.hosts.has(person.userId ?? "")
      const asking = { now, isStaff }
      const isAlone = booked.length === 1
      const caller = callerOf(person.userId)
      const seats = isAlone ? takenOf(meeting) : 1
      const sharedIn = (first: number, last: number) =>
        meetings.filter(
          (one) =>
            one !== meeting &&
            !one.isCancelled &&
            one.typeId === meeting.typeId &&
            one.capacity !== null &&
            meeting.capacity !== null &&
            one.start >= first &&
            one.start < last &&
            hasSameHosts(one, meeting)
        )
      const isInWindow = (one: Meeting) => model.isInWindow(one, one.timeZone, asking)
      // Someone who goes along and is there already needs no other seat.
      const along = isAlone ? meeting.people.filter((one) => one !== person && isIn(one)) : []
      const seatsIn = (there: Meeting) =>
        along.filter((one) => there.people.some((other) => isIn(other) && isSame(other, one))).length
      const roomyAt = (start: number) =>
        sharedIn(start, start + 1).find((one) => {
          const saved = seatsIn(one)
          if (saved > 0 && seatsOf(one) === seats - saved) {
            count("just fits")
          }
          return isInWindow(one) && seatsOf(one) + saved >= seats
        })
      const asked = near(sharedIn(-Infinity, Infinity))
      const { slots } = await api.getAvailability(
        { eventTypeId: meeting.typeId, bookingId: person.bookingId, key: person.key, ...between(asked) },
        caller
      )
      const expected = new Map<number, number>()
      for (const { start } of sharedIn(asked[0], asked[1])) {
        const roomy = roomyAt(start)
        if (roomy) {
          expected.set(start, seatsOf(roomy))
        }
      }
      if ((meeting.capacity ?? Infinity) >= seats) {
        for (const start of model.startsToMove(meeting, asked, asking, { isKept: !isAlone })) {
          expected.set(start, expected.get(start) ?? meeting.capacity ?? 1)
        }
      }
      const shown = [...expected].sort(([a], [b]) => a - b)
      compare(
        `${about}: where it can move`,
        slots.map(({ startTime, seatsLeft }) => [startTime.getTime() / 60_000, seatsLeft]),
        shown
      )

      const there = sharedIn(asked[0], asked[1]).map(({ start }) => start)
      const likely = [...shown.map(([start]) => start), ...there, ...there]
      const start =
        likely.length > 0 && random.isLikely(0.9) ? random.pick(likely) : asked[0] + random.below(asked[1] - asked[0])
      const others = sharedIn(start, start + 1)
      const roomy = roomyAt(start)
      const isOpen = model.startsToMove(meeting, [start, start + 1], asking, { isKept: !isAlone }).length > 0
      const whatShouldHappen = (): string[] => {
        if (start === meeting.start) {
          return ["ok"]
        }
        if (roomy) {
          return [hasUser(roomy, person.userId) ? "CONFLICT" : "ok"]
        }
        if (others.length > 0) {
          return [others.some(isInWindow) ? "FULL" : "CLOSED"]
        }
        return isOpen ? ["ok"] : ["TAKEN", "CLOSED"]
      }
      const wanted = whatShouldHappen()
      const { result, code } = await outcome(
        api.rescheduleBooking(
          { bookingId: person.bookingId, key: person.key, eventId: meeting.id, startTime: new Date(start * 60_000) },
          caller
        )
      )
      if (!wanted.includes(code)) {
        compare(`${about}: moves to ${new Date(start * 60_000).toISOString()}`, [code], wanted)
      }
      count(`move ${code}`)
      if (!result || start === meeting.start) {
        return
      }
      const [event] = result.events
      if (roomy) {
        compare(`${about}: moves in with others`, [event!.id], [roomy.id])
      }
      const copy = () =>
        add({
          ...meeting,
          id: event!.id,
          hosts: new Map([...meeting.hosts.keys()].map((userId) => [userId, now])),
          start,
          people: []
        })
      const target = roomy ?? (isAlone ? meeting : copy())
      if (target === meeting) {
        meeting.start = start
      } else {
        const going = isAlone ? meeting.people : [person]
        meeting.people = meeting.people.filter((one) => !going.includes(one))
        // Someone who's there already keeps that place, and doesn't get a second one. Moving is a yes to an invitation.
        for (const other of target.people.filter(({ status }) => status === "invited")) {
          if (going.some((one) => one !== person && isIn(one) && isSame(one, other))) {
            other.status = "confirmed"
            count("moves to an invitation")
          }
        }
        target.people.push(...going.filter((one) => one === person || !hasPerson(target, one)))
        count(`${isAlone ? "all" : "one"} ${roomy ? "join" : "moves out"}`)
        settle(meeting)
      }
      const isRequest = meeting.eventType.requiresConfirmation && !isStaff
      person.status = isRequest ? "pending" : "confirmed"
      person.answerBy = isRequest ? answerByOf(target, now) : null
      settle(target)
    }

    const steps: [number, (meeting: Meeting) => Promise<void>][] = [
      [53, signUp],
      [61, invite],
      [69, answer],
      [73, decide],
      [78, leave],
      [84, change],
      [100, move]
    ]
    if (action < 34 || (alive.length === 0 && action < 80)) {
      await book()
    } else if (action < 40 || alive.length === 0) {
      await makeGroupEvent()
    } else if (action < 46) {
      await bringBack()
    } else {
      const groupEvents = alive.filter(({ typeId }) => typeId === null)
      const [, doIt] = steps.find(([below]) => action < below)!
      const instead = groupEvents.length > 0 ? signUp : move
      const what = doIt === signUp ? instead : doIt
      const which = random.pick(what === signUp ? groupEvents : alive)
      if (process.env["TRACE"]) {
        console.warn(about, what.name, which.id, new Date(now).toISOString(), JSON.stringify(which))
      }
      await what(which)
    }

    const { events } = await api.listEvents({
      ...between([today - day, today + 16 * day]),
      orgId: "acme",
      status: ["scheduled", "cancelled"],
      limit: 100
    })
    const line = (id: string, ...rest: unknown[]) => [id, ...rest]
    compare(
      `${about}: every event after action ${action}`,
      events
        .map(({ id, status, coming, seatsLeft, startTime }) =>
          status === "cancelled" ? line(id, status) : line(id, status, coming, seatsLeft, startTime.getTime() / 60_000)
        )
        .sort(),
      meetings
        .map((meeting) =>
          meeting.isCancelled
            ? line(meeting.id, "cancelled")
            : line(
                meeting.id,
                "scheduled",
                meeting.people.filter(({ status }) => status === "confirmed").length,
                seatsOf(meeting),
                meeting.start
              )
        )
        .sort()
    )
    const running = meetings.filter(({ isCancelled }) => !isCancelled)
    if (running.length > 0) {
      const { id, people } = random.pick(running)
      const { attendees } = await api.listAttendees({ eventId: id, limit: 100 })
      compare(
        `${about}: who's in it after action ${action}`,
        attendees.map(({ bookingId, status }) => `${bookingId} ${status}`).sort(),
        people.map(({ bookingId, status }) => `${bookingId} ${status}`).sort()
      )
    }
  }
  await test.app.deliverEvents()
  // The server puts people on events over what they have, and takes seats away from under them.
  const everyEvent = new Set(meetings.map(({ id }) => id))
  await checkEverything(test, { all: everyEvent, over: everyEvent, crowded: everyEvent })
  compare(`seed ${seed}: errors`, test.errors, [])
}

describe("random group events", () => {
  // `SEEDS=500 FIRST=1000 vp test run src/stressSeats.test.ts` tries others.
  const { first, seeds, tooRare } = seedsFor(40)

  it("have the seats, people and times that a second calculation says", async () => {
    const counts: Record<string, number> = {}
    const failures: string[] = []
    for (let seed = first; seed < first + seeds; seed += 1) {
      try {
        await tryOut(seed, counts)
      } catch (error) {
        const { message, issues, actual } = error as Error & { issues?: unknown; actual?: unknown }
        failures.push(`seed ${seed}: ${message} ${JSON.stringify(issues ?? actual ?? "")}`)
      }
    }
    if (process.env["COUNTS"]) {
      console.warn(JSON.stringify(counts))
    }
    expect(failures).toEqual([])
    // Enough of each has to happen for this to say anything. What's rare needs more than the usual few seeds.
    const usual = ["book ok", "book FULL", "move ok", "answer ok", "sign up ok", "ranOut"]
    const rare = ["along", "all join", "one join", "one moves out", "back ok", "answer FULL", "book CONFLICT"]
    expect([...tooRare(counts, usual, 1 / 10), ...tooRare(counts, rare, 1 / 100)]).toEqual([])
  }, 600_000)
})
