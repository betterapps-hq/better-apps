// Random waitlists: of one event, of each date of a class, and of a class that's booked as a whole. People join, answer,
// book again and leave, while hosts promote them, decide, and change the seats, the waitlist and the time. What everyone
// has, and what they were told, is checked against a second, simpler calculation.
import { describe, expect, it, vi } from "vite-plus/test"
import { adminSeesAll, at, colleagues, guest, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { chance, compare } from "../test/random.js"
import { checkStatuses } from "../test/statuses.js"
import { SchedulingError } from "./errors.js"

stopTheClock()

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

type Status = "confirmed" | "offered" | "pending" | "waitlisted" | "invited" | "declined" | "cancelled"

/** What someone has in one event, or in a class as a whole. */
type Place = {
  status: Status
  /** In milliseconds. */
  answerBy: number | null
  /** Their turn on the waitlist, once they were on it. */
  turn: number | null
  rule: string | null
  /** What they had when their time on the waitlist was up, until a timer tells them. */
  had?: Pick<Place, "status" | "answerBy"> | null
}

type Person = {
  id: string
  key: string
  name: string
  userId: string | null
  isInvited: boolean
  has: Map<Room, Place>
}

type Waitlist = { size: number; mustConfirm: boolean; confirmWithin: number; closeBefore: number }

/** An event with seats, or a class that's booked as a whole. */
type Room = {
  id: string
  /** When its dates start, the first one first. An event has one. */
  dates: number[]
  /** Until when people can sign up, when that's after the first date. */
  closesAt: number | null
  isOn: boolean
  capacity: number
  waitlist: Waitlist | null
  requiresConfirmation: boolean
  confirmWithin: number | null
}

async function outcome<Result>(call: Promise<Result>): Promise<{ result: Result | null; code: string }> {
  return call.then(
    (result) => ({ result, code: "ok" }),
    (error: unknown) => {
      if (error instanceof SchedulingError) {
        return { result: null, code: error.code }
      }
      throw error
    }
  )
}

/** Colleagues of the hosts, and people from outside. */
const accounts = [...colleagues.map(({ id }) => id), "sam", "nina", "hal"]

const isPart = ({ status }: Place) => !["declined", "cancelled"].includes(status)
const hasSeat = ({ status }: Place) => ["confirmed", "pending", "offered"].includes(status)

/** The steps of the set that's running, for a failure to show the latest. */
const steps: string[] = []

async function tryOut(seed: number, counts: Record<string, number>) {
  steps.length = 0
  const random = chance(seed)
  const looking = chance(seed + 500_000)
  vi.setSystemTime(at("2027-01-04T08:00"))
  const count = (name: string) => void (counts[name] = (counts[name] ?? 0) + 1)
  const kind = random.pick(["event", "dates", "whole"] as const)
  const isWhole = kind === "whole"
  const limits = { rowsPerChange: random.pick([3, 12, 1000]) }
  const test = setup({ ...adminSeesAll, limits }, { people: colleagues, isShuffled: random.isLikely(0.5) }) as TestApp
  const { api } = test
  const ada = test.as("ada")
  const someWaitlist = (): Waitlist => ({
    size: random.pick([1, 3, 1000, 1000]),
    mustConfirm: random.isLikely(0.65),
    confirmWithin: random.pick([10, 90, 12 * 60]),
    closeBefore: random.pick([0, 60, 60, 24 * 60])
  })
  const settings = {
    capacity: random.pick([1, 1, 2, 3]),
    waitlist: random.isLikely(0.95) ? someWaitlist() : null,
    requiresConfirmation: random.isLikely(0.35),
    confirmWithin: random.pick([null, 60, 30 * 60])
  }
  const first = Date.now() + random.pick([1, 2, 5, 9]) * day + 10 * hour
  // Some classes go on while people still sign up, so a place is held or waited for past the start of a date.
  const every = isWhole && random.isLikely(0.6) ? day : 7 * day
  const closesAt = isWhole && random.isLikely(0.7) ? first + random.pick([0.5, 1, 1.4, 2.5, 9]) * day : null
  const made = await api.createEvent(
    {
      title: "Epee",
      startTime: new Date(first),
      durationMinutes: 60,
      timeZone: "UTC",
      isPublic: true,
      hosts: [{ userId: "maya" }],
      ...(kind === "event"
        ? {}
        : { recurrence: `FREQ=${every === day ? "DAILY" : "WEEKLY"};COUNT=3`, bookedAsWhole: isWhole }),
      ...(closesAt === null ? {} : { closesAt: new Date(closesAt) }),
      ...settings
    },
    ada
  )
  const seriesId = made.seriesId ?? ""
  const eventIds =
    kind === "event" ? [made.event.id] : (await api.listEvents({ seriesId, limit: 10 }, ada)).events.map(({ id }) => id)
  const starts = eventIds.map((_, index) => first + index * every)
  const rooms: Room[] = (isWhole ? [seriesId] : eventIds).map((id, index) => ({
    id,
    dates: isWhole ? starts : [starts[index]!],
    closesAt,
    isOn: true,
    ...settings
  }))
  const people: Person[] = []
  let guests = 0
  let turns = 0
  /** How often each person heard something about each event, or about a class as a whole. */
  const heard = new Map<string, number>()
  const tell = (type: string, person: Person, room: Room) => {
    const key = `${type} ${person.id} ${room.id}`
    heard.set(key, (heard.get(key) ?? 0) + 1)
  }

  /** When its next date starts, or `null` once the last one has. */
  const next = ({ dates }: Room) => dates.find((start) => start > Date.now()) ?? null
  const closes = ({ dates, closesAt: until, waitlist }: Room) =>
    waitlist && Math.min(Math.max(...dates), Math.max(dates[0]!, until ?? 0) - waitlist.closeBefore * minute)
  const isClosed = (room: Room) => (closes(room) ?? 0) <= Date.now()
  const placesIn = (room: Room) => people.flatMap(({ has }) => has.get(room) ?? [])
  const taken = (room: Room) => placesIn(room).filter(hasSeat).length
  const waiting = (room: Room) =>
    people
      .flatMap((person) => {
        const place = person.has.get(room)
        return place?.status === "waitlisted" ? [{ person, place }] : []
      })
      .sort((a, b) => a.place.turn! - b.place.turn!)
  const seats = (room: Room) => (waiting(room).length > 0 ? 0 : Math.max(0, room.capacity - taken(room)))
  const end = (place: Place, status: "declined" | "cancelled", rule: string | null = null) =>
    Object.assign(place, { status, answerBy: null, rule })

  const expire = (place: Place, person: Person, room: Room, rule: string) => {
    const { status, answerBy } = place
    Object.assign(end(place, "cancelled", rule), { had: { status, answerBy } })
    tell("expired", person, room)
  }
  /** For when something else happens to a room before a timer told anyone that their time was up. */
  const undoExpiry = (room: Room) => {
    for (const person of people) {
      const place = person.has.get(room)
      if (place?.had) {
        Object.assign(place, { ...place.had, rule: null, had: null })
        const key = `expired ${person.id} ${room.id}`
        heard.set(key, heard.get(key)! - 1)
      }
    }
  }
  /** Ends what ran out. Everyone sees that at once, and the next one gets their place when a timer runs. */
  const runOut = () => {
    const now = Date.now()
    for (const room of rooms.filter(({ isOn }) => isOn)) {
      for (const person of people) {
        const place = person.has.get(room)
        const isLate = place !== undefined && place.answerBy !== null && place.answerBy <= now
        if (place?.status === "pending" && isLate) {
          end(place, "declined", "noAnswer")
        } else if (place?.status === "offered" && isLate && place.answerBy! < (closes(room) ?? Infinity)) {
          expire(place, person, room, "notConfirmed")
        } else if (place && ["offered", "waitlisted"].includes(place.status) && isClosed(room)) {
          expire(place, person, room, "waitlistClosed")
        }
      }
    }
  }

  /** Gives someone their place, or asks whoever still has to say yes to that. */
  const give = (person: Person, room: Room, { isAgreed = false, hasSaidYes = false } = {}) => {
    const place = person.has.get(room)!
    const now = Date.now()
    if (!isAgreed && !hasSaidYes && room.waitlist?.mustConfirm) {
      const answerBy = Math.min(closes(room)!, now + room.waitlist.confirmWithin * minute)
      Object.assign(place, { status: "offered", answerBy })
      tell("offered", person, room)
    } else if (!isAgreed && room.requiresConfirmation && !person.isInvited) {
      const answerBy = Math.min(next(room)!, now + (room.confirmWithin ?? Infinity) * minute)
      Object.assign(place, { status: "pending", answerBy })
    } else {
      Object.assign(place, { status: "confirmed", answerBy: null })
      tell("confirmed", person, room)
    }
  }
  const passOn = () => {
    for (const room of rooms.filter((one) => one.isOn && !isClosed(one))) {
      for (const { person } of waiting(room).slice(0, Math.max(0, room.capacity - taken(room)))) {
        give(person, room)
      }
    }
  }
  const deliver = async () => {
    await test.app.deliverEvents()
    await test.app.deliverEvents()
    people.flatMap(({ has }) => [...has.values()]).forEach((place) => Object.assign(place, { had: null }))
    passOn()
  }

  const whyNotWait = (room: Room): string => {
    if (room.waitlist === null) {
      return "FULL"
    }
    if (isClosed(room)) {
      return "CLOSED"
    }
    return waiting(room).length >= room.waitlist.size ? "FULL" : "waits"
  }
  /** What signing up for a room does for someone who isn't in it. A host's yes, or their invitation, is good for longer. */
  const entry = (
    room: Room,
    {
      waitlist,
      allowConflicts = false,
      isAsked = false
    }: { waitlist: boolean; allowConflicts?: boolean; isAsked?: boolean }
  ) => {
    if (!room.isOn) {
      return "CONFLICT"
    }
    if (!isAsked && (room.closesAt ?? room.dates[0]!) <= Date.now()) {
      return "CLOSED"
    }
    if (seats(room) > 0 || allowConflicts) {
      return "ok"
    }
    return waitlist ? whyNotWait(room) : "FULL"
  }
  const enter = (person: Person, room: Room, how: string, { isAgreed = false } = {}) => {
    const isAsked = room.requiresConfirmation && !isAgreed && how === "ok"
    const answerBy = Math.min(next(room)!, Date.now() + (room.confirmWithin ?? Infinity) * minute)
    const status = isAsked ? "pending" : "confirmed"
    turns += 1
    person.has.set(room, {
      status: how === "waits" ? "waitlisted" : status,
      answerBy: isAsked ? answerBy : null,
      turn: how === "waits" ? turns : null,
      rule: null
    })
    if (how === "waits") {
      tell("joined", person, room)
    }
  }
  const newPerson = (
    { id, name, userId, isInvited }: { id: string; name: string | null; userId: string | null; isInvited: boolean },
    key: string | null
  ): Person => {
    const person = { id, key: key ?? "", name: name ?? id, userId, isInvited, has: new Map() }
    people.push(person)
    return person
  }
  const refOf = ({ id: bookingId, key }: Person) => ({ bookingId, ...(key === "" ? {} : { key }) })
  const actorOf = ({ userId }: Person) => (userId === null ? guest : test.as(userId))
  /** Everything that a room is, by the name a call has for it. */
  const target = (room: Room) => (isWhole ? { seriesId } : { eventId: room.id })

  const look = async (about: string) => {
    for (const person of people) {
      const { booking, events } = await api.getBooking(refOf(person), actorOf(person))
      const real = isWhole
        ? [{ ...booking, id: seriesId }]
        : events.map(({ id, status, answerBy, endedBy, waitlistPosition }) => ({
            id,
            status,
            answerBy,
            endedBy,
            waitlistPosition
          }))
      const model = [...person.has].map(([room, place]) => {
        const status = !room.isOn && isPart(place) ? "cancelled" : place.status
        const position = waiting(room).findIndex((one) => one.person === person)
        return [room.id, status, room.isOn ? place.answerBy : null, position === -1 ? null : position + 1, place.rule]
      })
      compare(
        `${about}: what ${person.name} has`,
        real.map((one) => [
          one.id,
          one.status,
          one.answerBy?.getTime() ?? null,
          one.waitlistPosition,
          one.endedBy?.rule ?? null
        ]),
        model.sort((a, b) => real.findIndex(({ id }) => id === a[0]) - real.findIndex(({ id }) => id === b[0]))
      )
      if (isWhole) {
        const wanted = model[0]![1]
        // A date that has started keeps what they had there, apart from what they only hoped for.
        const said = events.filter(
          ({ status, startTime }) =>
            startTime.getTime() > Date.now() || ["pending", "offered", "waitlisted"].includes(status)
        )
        compare(
          `${about}: dates of ${person.name}`,
          said.map(({ status }) => status),
          said.map(() => wanted)
        )
      }
    }
    for (const room of rooms.filter((one) => one.isOn && next(one) !== null)) {
      const nextId = eventIds[room.dates.indexOf(next(room)!)]!
      const { event } = await api.getEvent({ eventId: isWhole ? nextId : room.id }, ada)
      const { coming } = event
      const { seatsLeft, waitlisted } = isWhole ? (await api.getSeries({ seriesId }, ada)).series : event
      const isComing = placesIn(room).filter(({ status }) => status === "confirmed").length
      compare(`${about}: counts`, [coming, seatsLeft, waitlisted], [isComing, seats(room), waiting(room).length])
    }
  }

  /** What people do. */
  const act = async (about: string, action: string) => {
    const known = people.length > 0 ? random.pick(people) : null
    const room = random.pick(rooms)
    const waitlist = random.isLikely(0.75)
    if (action === "join" || action === "again") {
      const free = accounts.filter((id) => !people.some(({ userId, has }) => userId === id && has.size > 0))
      const withAccount = people.filter(({ userId }) => userId !== null)
      const again = action === "again" && withAccount.length > 0 ? random.pick(withAccount) : null
      const newId = random.isLikely(0.4) && free.length > 0 ? random.pick(free) : null
      const userId = again?.userId ?? newId
      const name = `G${(guests += 1)}`
      const own = userId === null ? [] : people.filter((one) => one.userId === userId)
      const mine = own.find(({ has }) => {
        const place = has.get(room)
        return place && isPart(place)
      })
      const place = mine?.has.get(room)
      const real = await outcome(
        api.book(
          { ...target(room), waitlist, ...(userId === null ? { name, email: `${name}@client.test` } : {}) },
          userId === null ? guest : test.as(userId)
        )
      )
      if (mine && place && room.isOn) {
        // Someone who was only invited still needs a seat, or waits for one.
        const how = place.status === "invited" ? entry(room, { waitlist, isAsked: true }) : "ok"
        compare(`${about} with ${place.status}: answer`, [real.code], [how === "waits" ? "ok" : how])
        compare(`${about}: booking`, [real.result?.booking.id ?? mine.id], [mine.id])
        count(`again ${place.status} ${how}`)
        if (place.status === "offered") {
          give(mine, room, { hasSaidYes: true })
        } else if (place.status === "invited" && how === "ok") {
          Object.assign(place, { status: "confirmed" })
        } else if (place.status === "invited" && how === "waits") {
          turns += 1
          Object.assign(place, { status: "waitlisted", turn: turns })
          tell("joined", mine, room)
        }
        return
      }
      const how = entry(room, { waitlist })
      compare(`${about}: answer`, [real.code], [how === "waits" ? "ok" : how])
      count(`join ${how}`)
      if (real.result) {
        enter(newPerson({ ...real.result.booking, isInvited: false }, real.result.key), room, how)
      }
    } else if (action === "join all") {
      const skipTaken = random.isLikely(0.5)
      const name = `G${(guests += 1)}`
      const real = await outcome(api.book({ seriesId, waitlist, skipTaken, name, email: `${name}@client.test` }, guest))
      const open = rooms.filter(({ isOn }) => isOn).map((one) => ({ one, how: entry(one, { waitlist }) }))
      const joining = open.filter(({ how }) => how === "ok" || how === "waits")
      const refused = open.find(({ how }) => how !== "ok" && how !== "waits")
      const isRefused = joining.length === 0 || (refused !== undefined && !skipTaken)
      compare(`${about}: answer`, [real.code], [isRefused ? (refused?.how ?? "CLOSED") : "ok"])
      count(`join all ${real.code}`)
      if (real.result) {
        const person = newPerson({ ...real.result.booking, isInvited: false }, real.result.key)
        joining.forEach(({ one, how }) => enter(person, one, how))
      }
    } else if (action === "leave" && known) {
      const isOne = !isWhole && random.isLikely(0.4)
      const [some] = [...known.has.keys()]
      const real = await outcome(
        isOne && some
          ? api.cancelBookingEvent({ ...refOf(known), eventId: some.id }, actorOf(known))
          : api.cancelBooking(refOf(known), actorOf(known))
      )
      compare(`${about}: answer`, [real.code], ["ok"])
      for (const [one, place] of known.has) {
        if (isPart(place) && (!isOne || one === some)) {
          count(`leave ${place.status}`)
          end(place, "cancelled")
        }
      }
    } else if (action === "answer") {
      const held = people.filter(({ has }) => [...has].some(([one, { status }]) => one.isOn && status === "offered"))
      const person = held.length > 0 && random.isLikely(0.8) ? random.pick(held) : known
      if (!person) {
        return
      }
      const answer = random.pick(["yes", "yes", "no", "no", "no", "maybe"] as const)
      const real = await outcome(api.answerInvitation({ ...refOf(person), answer }, actorOf(person)))
      const all = [...person.has].filter(([one, place]) => one.isOn && isPart(place))
      const offered = all.filter(([, { status }]) => status === "offered")
      const isFull = all.some(([one, { status }]) => status === "invited" && seats(one) === 0)
      if (person.isInvited) {
        const wanted = answer === "yes" && isFull ? "FULL" : "ok"
        compare(`${about} ${answer} of someone invited: answer`, [real.code], [all.length === 0 ? "CONFLICT" : wanted])
        if (real.result) {
          for (const [one, place] of all) {
            count(`invited ${place.status} ${answer}`)
            if (answer !== "yes") {
              Object.assign(place, { status: "invited", turn: null, answerBy: null })
            } else if (place.status === "offered") {
              give(person, one, { hasSaidYes: true })
            } else if (place.status === "invited") {
              place.status = "confirmed"
            }
          }
        }
      } else if (offered.length === 0) {
        compare(`${about}: refused`, [real.result === null], [true])
      } else {
        compare(`${about} ${answer}: answer`, [real.code], [answer === "maybe" ? "INVALID_INPUT" : "ok"])
        count(`offer ${answer}`)
        for (const [one, place] of answer === "maybe" ? [] : offered) {
          if (answer === "yes") {
            give(person, one, { hasSaidYes: true })
          } else {
            end(place, "cancelled")
          }
        }
      }
    }
  }

  /** What hosts do. */
  const host = async (about: string, action: string) => {
    const room = random.pick(rooms)
    const known = people.length > 0 ? random.pick(people) : null
    if (action === "promote") {
      const line = people.filter(({ has }) => [...has.values()].some(({ status }) => status === "waitlisted"))
      const person = line.length > 0 && random.isLikely(0.8) ? random.pick(line) : known
      if (!person) {
        return
      }
      const isOne = !isWhole && random.isLikely(0.5)
      const [some] = [...person.has.keys()]
      const real = await outcome(
        isOne && some
          ? api.promoteBookingEvent({ bookingId: person.id, eventId: some.id }, ada)
          : api.promoteBooking({ bookingId: person.id }, ada)
      )
      const all = [...person.has].filter(([one]) => !isOne || one === some)
      const waits = all.filter(([one, { status }]) => one.isOn && (status === "waitlisted" || status === "offered"))
      const isIn = all.some(([one, { status }]) => one.isOn && status === "confirmed")
      compare(`${about}: worked`, [real.code === "ok"], [waits.length > 0 || isIn])
      count(`promote ${real.code}`)
      waits.forEach(([one]) => give(person, one, { isAgreed: true }))
    } else if (action === "decide") {
      const asking = people.filter(({ has }) => [...has.values()].some(({ status }) => status === "pending"))
      if (asking.length === 0) {
        return
      }
      const person = random.pick(asking)
      const { requestId } = (await api.getBooking({ bookingId: person.id })).booking
      const status = random.pick(["confirmed", "declined"] as const)
      const real = await outcome(api.answerRequest({ bookingId: person.id, requestId: requestId ?? "", status }, ada))
      compare(`${about}: answer`, [real.code], ["ok"])
      const all = [...person.has].filter(([, place]) => place.status === "pending")
      count(`decide ${status}`)
      const isFromWaitlist = all.every(([, { turn }]) => turn !== null)
      for (const [one, place] of all) {
        if (status === "declined") {
          end(place, "declined")
        } else {
          Object.assign(place, { status, answerBy: null })
          if (isFromWaitlist) {
            tell("confirmed", person, one)
          }
        }
      }
    } else if (action === "add") {
      const name = `G${(guests += 1)}`
      const how = { waitlist: random.isLikely(0.5), allowConflicts: random.isLikely(0.5) }
      const real = await outcome(api.book({ ...target(room), ...how, person: { name } }, ada))
      const wanted = entry(room, { ...how, isAsked: true })
      compare(`${about} ${JSON.stringify(how)}: answer`, [real.code], [wanted === "waits" ? "ok" : wanted])
      count(`add ${wanted}`)
      if (real.result) {
        const { booking } = real.result
        const { keys } = await api.getBookingKeys({ bookingIds: [booking.id] })
        enter(newPerson({ ...booking, isInvited: false }, keys[booking.id]!), room, wanted, { isAgreed: true })
      }
    } else if (action === "invite") {
      const name = `G${(guests += 1)}`
      const asked = [{ name, email: `${name}@client.test` }]
      const real = await outcome<{ bookings: { id: string; name: string | null; userId: string | null }[] }>(
        isWhole
          ? api.inviteToSeries({ seriesId, people: asked }, ada)
          : api.invite({ eventId: room.id, people: asked }, ada)
      )
      compare(`${about}: answer`, [real.code], [room.isOn ? "ok" : "CONFLICT"])
      const [booking] = real.result?.bookings ?? []
      if (booking) {
        const { keys } = await api.getBookingKeys({ bookingIds: [booking.id] })
        const person = newPerson({ ...booking, isInvited: true }, keys[booking.id]!)
        person.has.set(room, { status: "invited", answerBy: null, turn: null, rule: null })
      }
    } else if (action === "seats" || action === "waitlist" || action === "confirming") {
      const change = {
        ...(action === "seats" ? { capacity: random.pick([1, 2, 2, 3, 4]) } : {}),
        ...(action === "waitlist" ? { waitlist: random.isLikely(0.15) ? null : someWaitlist() } : {}),
        ...(action === "confirming" ? { requiresConfirmation: random.isLikely(0.5) } : {})
      }
      if (rooms.every(({ isOn }) => !isOn)) {
        return
      }
      await (kind === "event"
        ? api.updateEvent({ eventId: room.id, ...change }, ada)
        : api.updateSeries({ seriesId, ...change }, ada))
      // A date that was cancelled, and whose time is over since, is left as it was.
      const reached = rooms.filter((one) => next(one) !== null)
      // Nobody left yet when a waitlist opens again at once.
      reached.filter(({ isOn }) => isOn && action === "waitlist").forEach(undoExpiry)
      reached.forEach((one) => Object.assign(one, change))
      count(action)
    } else if (action === "move") {
      if (!room.isOn) {
        return
      }
      const soonest = Math.ceil(Date.now() / minute) * minute + hour
      const before = next(room)!
      const start = Math.max(soonest, before + random.pick([-2 * day, -hour, hour, day]))
      const startTime = new Date(start)
      await (isWhole
        ? api.updateSeries({ seriesId, startTime }, ada)
        : api.updateEvent({ eventId: room.id, startTime }, ada))
      const isLater = start !== before
      undoExpiry(room)
      room.dates = room.dates.map((one) => (one >= before ? one + start - before : one))
      count(action)
      for (const person of people) {
        const place = person.has.get(room)
        // A host agrees to a time by picking it. A class as a whole is a lot more than its time, so that waits.
        if (!isWhole && isLater && place?.status === "pending") {
          Object.assign(place, { status: "confirmed", answerBy: null })
          if (place.turn !== null) {
            tell("confirmed", person, room)
          }
        }
      }
    } else if (action === "off") {
      // A class that's under way isn't cancelled as a whole. What's left of it is.
      if (!room.isOn || room.dates[0]! <= Date.now()) {
        return
      }
      await (isWhole ? api.cancelSeries({ seriesId }, ada) : api.cancelEvent({ eventId: room.id }, ada))
      // Whoever's time was up a moment ago hears that it was cancelled instead.
      undoExpiry(room)
      room.isOn = false
      count(action)
      for (const place of placesIn(room).filter(({ status }) =>
        ["pending", "offered", "waitlisted"].includes(status)
      )) {
        end(place, "cancelled")
      }
    } else if (action === "back" && !room.isOn && !isWhole) {
      const startTime = new Date(Math.max(room.dates[0]!, Date.now() + 3 * hour))
      await api.updateEvent({ eventId: room.id, status: "scheduled", startTime }, ada)
      Object.assign(room, { isOn: true, dates: [startTime.getTime()] })
      count(action)
    }
  }

  const byPeople = ["join", "join", "join", "join", "again", "leave", "leave", "leave", "answer"]
  const byHosts = ["promote", "promote", "decide", "decide", "add", "invite", "seats", "waitlist", "confirming", "move"]
  for (let step = 0; step < 40; step += 1) {
    vi.setSystemTime(Date.now() + 1000 + random.pick([0, 0, 0, 0.1, 0.1, 0.2, 1, 5, 15]) * hour)
    if (rooms.some((one) => one.isOn && next(one) === null)) {
      break
    }
    runOut()
    if (random.isLikely(0.6)) {
      await deliver()
    }
    const common = random.isLikely(0.55) ? byPeople : byHosts
    const isOff = rooms.some(({ isOn }) => !isOn)
    const some = random.isLikely(isOff ? 0.6 : 0.97) ? common : [isOff ? "back" : "off"]
    const statuses = new Set(people.flatMap(({ has }) => [...has.values()].map(({ status }) => status)))
    // Places are held and answered often, or the short run would hardly try that.
    const [, likely] = [["offered", "answer"] as const, ["waitlisted", "leave"] as const].find(([status]) =>
      statuses.has(status)
    ) ?? [null, null]
    const usual = likely && random.isLikely(0.6) ? likely : random.pick(some)
    const action = kind === "dates" && random.isLikely(0.15) ? "join all" : usual
    const about = `seed ${seed}, a ${kind}, step ${step}, ${action}`
    await look(`${about}, before`)
    await (byPeople.includes(action) || action === "join all" ? act(about, action) : host(about, action))
    runOut()
    await deliver()
    const line = people.map(({ name, isInvited, has }) => {
      const places = [...has].map(([room, { status, turn }]) => `${rooms.indexOf(room)} ${status} ${turn ?? ""}`)
      return `${name}${isInvited ? " (invited)" : ""} ${places.join(" ")}`
    })
    const about2 = rooms.map(({ capacity, dates, closesAt: until, isOn, waitlist }) =>
      JSON.stringify([capacity, dates.map((start) => new Date(start)), until && new Date(until), isOn, waitlist])
    )
    steps.push(`${new Date().toISOString()} ${action}: ${line.join(", ")}; ${about2.join(", ")}`)
    await look(about)
    checkEverything(
      test,
      { all: new Set(), over: new Set(eventIds), crowded: new Set() },
      { seats: false, isPassedOn: true }
    )
    await checkStatuses(test, looking, { seriesId, eventIds, isWhole })
  }
  runOut()
  await deliver()
  await look(`seed ${seed}, at last`)
  const names = {
    joined: "waitlist.joined",
    offered: "waitlist.offered",
    expired: "waitlist.expired",
    confirmed: "booking.confirmed"
  }
  const told = new Map<string, number>()
  for (const [name, type] of Object.entries(names)) {
    for (const { data } of await test.sent(type)) {
      const { booking, events, fromWaitlist } = data as {
        booking: { id: string }
        events: { id: string }[]
        fromWaitlist?: boolean
      }
      const about = isWhole ? [seriesId] : events.map((event) => event.id)
      for (const id of fromWaitlist === false ? [] : about) {
        const key = `${name} ${booking.id} ${id}`
        told.set(key, (told.get(key) ?? 0) + 1)
      }
    }
  }
  const inOrder = (map: Map<string, number>) =>
    [...map].filter(([, times]) => times > 0).sort(([a], [b]) => (a < b ? -1 : 1))
  compare(`seed ${seed}: messages`, inOrder(told), inOrder(heard))
  compare(`seed ${seed}: errors`, test.errors, [])
}

describe("random waitlists", () => {
  // `SEEDS=500 FIRST=1000 vp test run src/stressWaitlist.test.ts` tries others.
  const [firstSeed, seeds] = [Number(process.env["FIRST"] ?? 1), Number(process.env["SEEDS"] ?? 20)]

  it("give everyone the place, and the news, that a second calculation says", async () => {
    const counts: Record<string, number> = {}
    const failures: string[] = []
    for (let seed = firstSeed; seed < firstSeed + seeds; seed += 1) {
      try {
        await tryOut(seed, counts)
      } catch (error) {
        const { message, issues, actual } = error as Error & { issues?: unknown; actual?: unknown }
        const latest = steps.slice(-3).join("\n")
        failures.push(`seed ${seed}: ${message} ${JSON.stringify(issues ?? actual ?? "")} after\n${latest}`)
      }
    }
    if (process.env["COUNTS"]) {
      console.warn(JSON.stringify(counts))
    }
    expect(failures).toEqual([])
    const usual = ["join waits", "join ok", "offer yes", "offer no", "promote ok", "decide confirmed", "seats", "move"]
    expect(usual.filter((name) => (counts[name] ?? 0) < seeds / 20)).toEqual([])
  }, 600_000)
})
