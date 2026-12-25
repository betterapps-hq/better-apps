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
  answerBy: number | null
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
  status: string
  firstStartTime: number
  lastStartTime: number
  lastNumber: number
}

type BookingRow = { id: string; email: string | null; isInvited: number }

export function tables({ database }: Pick<TestApp, "database">) {
  const names = database.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
    name: string
  }[]
  const all = <Row>(ending: RegExp) => {
    const name = names.find((table) => ending.test(table.name))!.name
    return database.sqlite.prepare(`SELECT * FROM "${name}"`).all() as Row[]
  }
  return {
    places: all<Record<string, unknown>>(/attendee/i),
    events: all<Record<string, unknown>>(/event$/i),
    series: all<Record<string, unknown>>(/series$/i),
    log: all<Record<string, unknown>>(/log$/i),
    typeHosts: all<Record<string, unknown>>(/type_?host$/i),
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

/** Who's in one event: whether there's room for them, and until when their time is held. */
function checkPeople(event: EventRow, places: readonly Place[], isInvited: (place: Place) => boolean): string[] {
  const problems: string[] = []
  const { capacity } = JSON.parse(event.settings) as { capacity: number | null }
  const people = places.filter(({ role }) => role === "attendee")
  const taken = people.filter(({ status }) => status === "confirmed" || status === "pending")
  const booked = taken.filter((place) => !isInvited(place))
  if (event.status === "scheduled" && capacity !== null && taken.length > capacity) {
    problems.push(`${taken.length} people have ${capacity} seats`)
  }
  if (event.eventTypeId !== null && capacity === null && booked.length > 1) {
    problems.push(`${booked.length} people booked the same time`)
  }
  const accounts = [...taken, ...people.filter(({ status }) => status === "invited")]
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
    if (status === "pending" ? answerBy === null : answerBy !== expected) {
      problems.push(`the ${status} ${role} is held until ${answerBy}, and not ${expected}`)
    }
  }
  return problems
}

/** When everyone in an event is busy, and the values that their rows share with it. */
function checkTimes(event: EventRow, places: readonly Place[]): string[] {
  const settings = JSON.parse(event.settings) as { bufferBefore: number; bufferAfter: number }
  return places.flatMap((place) => {
    const isOn = event.status === "scheduled" && ["confirmed", "pending"].includes(place.status)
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

/**
 * Fails when someone is in two places, when more people are in an event than it has seats, or when a value that's kept
 * twice isn't the same in both. A turn that's given back is settled just after it's saved, so while other calls are
 * still going that isn't looked at.
 */
export function checkEverything(
  test: Pick<TestApp, "database">,
  { all, over, crowded = new Set() }: PutOn = { all: new Set(), over: new Set() },
  { isStillGoing = false } = {}
) {
  const {
    places: placeRows,
    events: eventRows,
    series: seriesRows,
    log,
    typeHosts,
    bookings: bookingRows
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
  for (const [eventId, own] of groupBy(places, (place) => place.eventId)) {
    const event = events.get(eventId)!
    problems.push(
      ...checkPeople(event, own, isInvited).filter((problem) => !(crowded.has(eventId) && problem.endsWith(" seats"))),
      ...checkTimes(
        event,
        own.filter(({ status }) => status !== "replaced")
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
  const series = seriesRows.map((row) => named<SeriesRow>(row))
  problems.push(...checkSeries(series, [...events.values()]))
  const counts = new Map<string, number>()
  for (const { logKey } of log.map((row) => named<{ logKey: string }>(row))) {
    const [, id] = /^(?:event|series):(.+):\d+$/.exec(logKey) ?? []
    if (id) {
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
  }
  for (const { id, lastNumber } of [...events.values(), ...series]) {
    const count = counts.get(id) ?? 0
    if (count !== lastNumber) {
      problems.push(`an event or series has ${count} entries, and its last number is ${lastNumber}`)
    }
  }
  expect(problems).toEqual([])
}
