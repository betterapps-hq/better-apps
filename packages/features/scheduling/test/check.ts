// Looks through every row for something that can't be, whatever the calls answered.
import { expect } from "vite-plus/test"
import type { TestApp } from "./app.js"

export type Place = {
  id: string
  eventId: string
  role: string
  status: string
  userId: string | null
  email: string | null
  bookingId: string | null
  startTime: number
  busyFrom: number | null
  busyTo: number | null
  busyNumber: number | null
  answer: string | null
  requestId: string | null
  answerBy: number | null
  waitNumber: number | null
  orgId: string
  eventTypeId: string | null
  createdAt: number
}

type EventRow = {
  id: string
  status: string
  startTime: number
  endTime: number
  orgId: string
  eventTypeId: string | null
  endedBy: string | null
  settings: string
  lastNumber: number
  seriesId: string | null
  position: number | null
  originalStartTime: number | null
}

type SeriesRow = {
  id: string
  bookedAsWhole: number
  settings: string
  status: string
  firstStartTime: number
  lastStartTime: number
  lastNumber: number
}

type BookingRow = {
  id: string
  name: string | null
  email: string | null
  userId: string | null
  isInvited: number
  seriesId: string | null
  status: string | null
  requestId: string | null
  answerBy: number | null
  waitNumber: number | null
}

export function tables({ database }: Pick<TestApp, "database">) {
  const names = database.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
    name: string
  }[]
  const all = <Row>(ending: RegExp) => {
    const { name } = names.find((table) => ending.test(table.name))!
    return database.sqlite.prepare(`SELECT * FROM "${name}"`).all() as Row[]
  }
  return {
    places: all<Record<string, unknown>>(/attendee/i),
    events: all<Record<string, unknown>>(/event$/i),
    series: all<Record<string, unknown>>(/series$/i),
    log: all<Record<string, unknown>>(/log$/i),
    typeHosts: all<Record<string, unknown>>(/type_?host$/i),
    resources: all<Record<string, unknown>>(/^(?!.*(?:event|series|type)).*resource$/i),
    uses: all<Record<string, unknown>>(/(?<!series)(?<!type)event_?resource$/i),
    bookings: all<Record<string, unknown>>(/booking$/i)
  }
}

/** Columns by the name the code gives them, whatever the database calls them. */
export function named<Row>(row: Record<string, unknown>): Row {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      value
    ])
  ) as Row
}

/** What a host asked for that's refused otherwise. */
export type PutOn = {
  /** Events that hosts were put on. */
  all: Set<string>
  /** Those of them that the answer said were in the way. */
  over: Set<string>
  /** Events that a host let more people into than there are seats. */
  crowded?: Set<string>
}

const groupBy = <Item>(items: readonly Item[], keyOf: (item: Item) => string): Map<string, Item[]> => {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item])
  }
  return groups
}

type Has = { status: string | null; answerBy: number | null; waitNumber: number | null }

/**
 * Whether a request, or a place that's held for someone, is over and its timer hasn't ended it yet. Whoever asked can
 * ask again, and its seat is free.
 */
const hasRunOut = ({ status, answerBy }: Pick<Has, "status" | "answerBy">) =>
  (status === "pending" || status === "offered") && answerBy !== null && answerBy <= Date.now()

const hasSeat = ({ status }: Pick<Has, "status">) => ["confirmed", "pending", "offered"].includes(status ?? "")

const isWaiting = ({ status }: Pick<Has, "status">) => status === "waitlisted"

type WaitlistSettings = { capacity: number | null; waitlist: { closeBefore: number } | null }

/**
 * What a waitlist has to have: everyone on it has their own number, and nobody waits while there's a seat for them. A
 * held place that ran out is given to someone else once its timer runs.
 */
function checkWaitlist(
  people: readonly Has[],
  { capacity, waitlist }: WaitlistSettings,
  start: number,
  { isPassedOn }: { isPassedOn: boolean }
): string[] {
  const waiting = people.filter(isWaiting)
  const numbers = waiting.map(({ waitNumber }) => waitNumber)
  const taken = people.filter(hasSeat)
  const isOpen = waitlist !== null && start - waitlist.closeBefore * 60_000 > Date.now()
  const isFree = capacity === null || taken.length < capacity
  return [
    ...(numbers.includes(null) ? ["someone waits without a number"] : []),
    ...(new Set(numbers).size < numbers.length ? ["two people have the same number on a waitlist"] : []),
    ...(people.some((one) => one.status === "offered" && one.waitNumber === null)
      ? ["a place is held for someone who didn't wait for it"]
      : []),
    ...(isPassedOn && isOpen && isFree && waiting.length > 0 && !taken.some(hasRunOut)
      ? [`${waiting.length} people wait while ${taken.length} of ${capacity} places are taken`]
      : [])
  ]
}

/** Who's in one event: whether there's room for them, and until when their time is held. */
function checkPeople(
  event: EventRow,
  places: readonly Place[],
  { isInvited, isWhole, isPassedOn }: { isInvited: (place: Place) => boolean; isWhole: boolean; isPassedOn: boolean }
): string[] {
  const problems: string[] = []
  const settings = JSON.parse(event.settings) as WaitlistSettings
  const { capacity } = settings
  const people = places.filter(({ role }) => role === "attendee")
  const taken = people.filter(hasSeat)
  if (!isWhole && event.status === "scheduled") {
    problems.push(...checkWaitlist(people, settings, event.startTime, { isPassedOn }))
  }
  const booked = taken.filter((place) => !isInvited(place))
  if (event.status === "scheduled" && capacity !== null && taken.length > capacity) {
    problems.push(`${taken.length} people have ${capacity} seats`)
  }
  if (event.eventTypeId !== null && capacity === null && booked.length > 1) {
    problems.push(`${booked.length} people booked the same time`)
  }
  const accounts = [...taken, ...people.filter(({ status }) => status === "invited" || status === "waitlisted")]
    .filter((place) => !hasRunOut(place))
    .map(({ userId }) => userId)
    .filter((userId) => userId !== null)
  if (new Set(accounts).size < accounts.length) {
    problems.push("someone has two places in one event")
  }

  const isKept = event.eventTypeId === null || booked.some(({ status }) => status === "confirmed")
  const last = Math.max(0, ...booked.map(({ answerBy }) => answerBy ?? 0))
  const held = event.status === "cancelled" || isKept || last === 0 ? null : last
  for (const place of places) {
    const { role, status, answerBy } = place
    const isAlong = role === "host" || (status === "confirmed" && isInvited(place))
    const expected = isAlong && status !== "replaced" ? held : null
    if (status === "pending" || status === "offered" ? answerBy === null : answerBy !== expected) {
      problems.push(`the ${status} ${role} is held until ${answerBy}, and not ${expected}`)
    }
  }
  return problems
}

/** When everyone in an event is busy, and the values that their rows share with it. */
function checkTimes(
  event: EventRow,
  places: readonly Place[],
  { isWhole, isGone }: { isWhole: boolean; isGone: (place: Place) => boolean }
): string[] {
  const settings = JSON.parse(event.settings) as { bufferBefore: number; bufferAfter: number }
  return places.flatMap((place) => {
    // Someone in a class as a whole can say no to one date, and keeps their place.
    const isFree = (isWhole && place.role === "attendee" && place.answer === "no") || isGone(place)
    const isOn = event.status === "scheduled" && ["confirmed", "pending"].includes(place.status) && !isFree
    const [before, after] = place.role === "host" ? [settings.bufferBefore, settings.bufferAfter] : [0, 0]
    const expected = {
      startTime: event.startTime,
      orgId: event.orgId,
      eventTypeId: event.eventTypeId,
      busyFrom: isOn ? event.startTime - before * 60_000 : null,
      busyTo: isOn ? event.endTime + after * 60_000 : null
    }
    return Object.entries(expected).flatMap(([name, value]) =>
      place[name as keyof Place] === value
        ? []
        : [`the ${place.status} ${place.role}'s ${name} is ${place[name as keyof Place]}, and not ${value}`]
    )
  })
}

/** What a series keeps of its dates: the first and last one that's on, and whether any is. */
function checkSeries(series: readonly SeriesRow[], events: readonly EventRow[]): string[] {
  return series.flatMap(({ id, status, firstStartTime, lastStartTime }) => {
    const dates = events.filter(({ seriesId }) => seriesId === id)
    const starts = dates.filter((event) => event.status === "scheduled").map(({ startTime }) => startTime)
    const [first, last] = [Math.min(...starts), Math.max(...starts)]
    const isRight =
      starts.length === 0
        ? status === "cancelled"
        : status === "scheduled" && firstStartTime === first && lastStartTime === last
    const has = `${status} from ${firstStartTime} to ${lastStartTime}`
    return [
      ...(isRight ? [] : [`a series is ${has}, and has ${starts.length} dates from ${first} to ${last}`]),
      ...(dates.some(({ position, originalStartTime }) => !position || !originalStartTime)
        ? ["a date of a series has no position or original start"]
        : [])
    ]
  })
}

const isPart = ({ status }: { status: string | null }) =>
  ["confirmed", "pending", "invited", "offered", "waitlisted"].includes(status ?? "")

/**
 * What a class that's booked as a whole has to have: a seat for everyone who's in it, one booking for each of them, and
 * the same on their row for every date that's left as on their booking.
 */
function checkWhole(
  { id, settings: json, status: isOn, firstStartTime, lastStartTime }: SeriesRow,
  { events, bookings, places }: { events: EventRow[]; bookings: BookingRow[]; places: Place[] },
  { now, isPassedOn }: { now: number; isPassedOn: boolean }
): string[] {
  const settings = JSON.parse(json) as WaitlistSettings & { closesAt: string | null }
  const { capacity, closesAt } = settings
  const own = bookings.filter(({ seriesId }) => seriesId === id)
  const taken = own.filter((one) => hasSeat(one) && !hasRunOut(one))
  const accounts = own
    .filter((one) => isPart(one) && !hasRunOut(one))
    .map(({ userId }) => userId)
    .filter((userId) => userId !== null)
  const left = events.filter(
    ({ seriesId, status, startTime }) => seriesId === id && (status === "cancelled" || startTime > now)
  )
  const problems = [
    ...(capacity !== null && taken.length > capacity ? [`${taken.length} people have ${capacity} seats`] : []),
    ...(new Set(accounts).size < accounts.length ? ["someone is in a class twice"] : [])
  ]
  const start = Math.max(firstStartTime, closesAt === null ? 0 : Date.parse(closesAt))
  if (isOn === "scheduled" && lastStartTime > now) {
    problems.push(...checkWaitlist(own, settings, start, { isPassedOn }))
  }
  for (const booking of own) {
    const theirs = places.filter(({ bookingId }) => bookingId === booking.id)
    // A date that has started keeps who was in it. Whatever someone still hopes for is the same everywhere.
    for (const { status, answerBy } of theirs) {
      const isHope = ["pending", "offered", "waitlisted"].includes(status)
      if (isHope && (status !== booking.status || answerBy !== booking.answerBy)) {
        problems.push(`a ${booking.status} booking still has a date that's ${status} until ${answerBy}`)
      }
    }
    for (const event of left) {
      const row = theirs.find(({ eventId }) => eventId === event.id)
      if (!row) {
        problems.push(...(isPart(booking) ? [`a ${booking.status} booking has no place on a date that's left`] : []))
      } else if (row.status !== booking.status || row.answerBy !== booking.answerBy) {
        problems.push(`a ${booking.status} booking until ${booking.answerBy} is ${row.status} until ${row.answerBy}`)
      }
      if (row && isWaiting(booking) && row.waitNumber !== booking.waitNumber) {
        problems.push(`someone waits as number ${booking.waitNumber}, and as ${row.waitNumber} on a date`)
      }
      if (row && booking.status === "pending" && row.requestId !== booking.requestId) {
        problems.push("a request isn't the same on a date as on its booking")
      }
    }
  }
  return problems
}

/**
 * Fails when someone is in two places, when more people are in an event than it has seats, or when a value that's kept
 * twice isn't the same in both. A turn that's given back is settled just after it's saved, so while other calls are
 * still going that isn't looked at. Free places are only looked at once every message is delivered, with `isPassedOn`,
 * since a long waitlist gets them a part at a time.
 */
export function checkEverything(
  test: Pick<TestApp, "database">,
  { all, over, crowded = new Set() }: PutOn = { all: new Set(), over: new Set() },
  {
    isStillGoing = false,
    seats = true,
    isPassedOn = false
  }: { isStillGoing?: boolean; seats?: boolean; isPassedOn?: boolean } = {}
) {
  const {
    places: placeRows,
    events: eventRows,
    series: seriesRows,
    log,
    typeHosts,
    bookings: bookingRows,
    resources,
    uses
  } = tables(test)
  const events = new Map(eventRows.map((row) => named<EventRow>(row)).map((event) => [event.id, event]))
  const bookings = new Map(bookingRows.map((row) => named<BookingRow>(row)).map((one) => [one.id, one]))
  const places = placeRows
    .map((row) => named<Place>(row))
    // The others only keep a number.
    .filter(({ eventId }) => eventId !== null)
    // A request that ran out in an event that ended for it is over. Its own timer, which is due, saves that.
    .filter(({ eventId, status }) => status !== "pending" || events.get(eventId)?.endedBy !== "noAnswer")
  const problems: string[] = []
  const busy = places.filter((row) => row.busyFrom !== null && row.role === "host")
  for (const theirs of groupBy(busy, ({ userId }) => userId ?? "").values()) {
    for (const [index, one] of theirs.entries()) {
      for (const other of theirs.slice(index + 1)) {
        const pair = [one, other]
        // Someone who's put on an event can lose a break. That isn't something they have on, so the answer doesn't say so.
        const [first, second] = pair.map(({ eventId, busyFrom, busyTo }) => {
          const { startTime, endTime } = events.get(eventId)!
          return pair.some((place) => all.has(place.eventId)) ? [startTime, endTime] : [busyFrom!, busyTo!]
        })
        const isOverlap = first![0]! < second![1]! && first![1]! > second![0]!
        if (isOverlap && !pair.some((place) => over.has(place.eventId))) {
          problems.push(`${one.userId} is in two places`)
        }
      }
    }
  }
  const inRooms = uses
    .map((row) => named<{ eventId: string; resourceId: string }>(row))
    .map(({ eventId, resourceId }) => ({ resourceId, ...events.get(eventId)! }))
    .filter(({ status }) => status === "scheduled")
  for (const theirs of groupBy(inRooms, ({ resourceId }) => resourceId).values()) {
    for (const [index, one] of theirs.entries()) {
      for (const other of theirs.slice(index + 1)) {
        const isOverlap = one.startTime < other.endTime && one.endTime > other.startTime
        if (isOverlap && !over.has(one.id) && !over.has(other.id)) {
          problems.push(`two events use one resource, ${one.id} and ${other.id}`)
        }
      }
    }
  }
  for (const { bookingId, userId, email } of places) {
    const booking = bookings.get(bookingId ?? "")
    if (booking && userId === null && email !== booking.email) {
      problems.push(`a place isn't under its booking's address, ${booking.email}`)
    }
  }
  for (const place of places.filter(({ status }) => status === "replaced")) {
    if (place.busyFrom !== null || place.busyTo !== null) {
      problems.push(`${place.userId} is still busy with an event they were taken off`)
    }
  }
  const isInvited = ({ bookingId }: Place) => bookings.get(bookingId ?? "")?.isInvited === 1
  const series = seriesRows.map((row) => named<SeriesRow>(row))
  const whole = series.filter(({ bookedAsWhole }) => bookedAsWhole === 1)
  // Whose data was removed. The row stays, without a time that they're busy.
  const isGone = ({ role, userId, email, bookingId }: Place) =>
    role === "attendee" && userId === null && email === null && bookings.get(bookingId ?? "")?.name === null
  const isInWhole = ({ seriesId }: EventRow) => whole.some(({ id }) => id === seriesId)
  const isAboutSeats = (problem: string) => problem.endsWith(" seats")
  for (const [eventId, own] of groupBy(places, (place) => place.eventId)) {
    const event = events.get(eventId)!
    problems.push(
      ...checkPeople(event, own, { isInvited, isWhole: isInWhole(event), isPassedOn }).filter(
        (problem) => !((crowded.has(eventId) || !seats) && isAboutSeats(problem))
      ),
      ...checkTimes(
        event,
        own.filter(({ status }) => status !== "replaced"),
        { isWhole: isInWhole(event), isGone }
      )
    )
  }
  for (const one of whole) {
    const all = { events: [...events.values()], bookings: [...bookings.values()], places }
    const isCrowded = !seats || all.events.some(({ id, seriesId }) => seriesId === one.id && crowded.has(id))
    problems.push(
      ...checkWhole(one, all, { now: Date.now(), isPassedOn }).filter(
        (problem) => !(isCrowded && isAboutSeats(problem))
      )
    )
  }
  for (const { userId, eventTypeId, lastTurnAt } of typeHosts.map((row) =>
    named<{ userId: string; eventTypeId: string; lastTurnAt: number | null }>(row)
  )) {
    const turns = busy.filter((place) => place.userId === userId && place.eventTypeId === eventTypeId)
    const newest = turns.reduce((latest, { createdAt }) => Math.max(latest, createdAt), 0)
    if (newest > (lastTurnAt ?? 0)) {
      problems.push(`${userId} had a turn that doesn't count`)
    }
    // Turns that are given in the same millisecond get one after the other.
    if (!isStillGoing && (lastTurnAt ?? 0) > newest + 1000) {
      problems.push(`${userId} gave a turn back that still counts`)
    }
  }
  problems.push(...checkSeries(series, [...events.values()]))
  const counts = new Map<string, number>()
  for (const { logKey } of log.map((row) => named<{ logKey: string }>(row))) {
    const [, id] = /^(?:event|series|resource):(.+):\d+$/.exec(logKey) ?? []
    if (id) {
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
  }
  const numbered = resources.map((row) => named<{ id: string; lastNumber: number }>(row))
  for (const { id, lastNumber } of [...events.values(), ...series, ...numbered]) {
    const count = counts.get(id) ?? 0
    if (count !== lastNumber) {
      problems.push(`an event, series or resource has ${count} entries, and its last number is ${lastNumber}`)
    }
  }
  expect(problems).toEqual([])
}
