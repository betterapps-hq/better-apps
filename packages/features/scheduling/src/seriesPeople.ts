// What a change to a series does to the people in its dates: when they're busy, and what they hear. The dates and their
// hosts change at once. Very many people can be in them, so those follow a part at a time.
import type { Where, WriteOperation } from "better-apps"
import { changeForEveryone, changePlace, log, logSeries, send, type Draft } from "./change.js"
import { findIn, groupsOf, isPresent, unique, type Engine } from "./engine.js"
import {
  emptyCrowd,
  endIfRunOut,
  forgetOldTime,
  isPartOfIt,
  loadAround,
  loadHosts,
  loadSeries,
  notRunOut,
  partOfIt,
  readDirectory,
  withBookings,
  type BookedEvent,
  type HostedEvent,
  type LoadedEvent,
  type LoadedSeries,
  type Placed
} from "./load.js"
import { makeChange } from "./makeChange.js"
import { aboutConfirmed, toPersonIn } from "./messages.js"
import { addPlace } from "./places.js"
import type { BookingStatus } from "./records.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  logModel,
  type AttendeeRow,
  type BookingRow,
  type EventRow
} from "./schema.js"
import { firstStatus, toPlaceStatus } from "./views.js"
import { hopeful, isHopeful, noLonger } from "./wholeClass.js"

/** What a change to a series still has to do for the people in its dates. It's kept as JSON between two parts. */
export type Reach = {
  /** Which change it is. */
  id: string
  seriesId: string
  by: Draft["by"]
  reason: string | null
  /** Whether the class is booked as a whole, so a change to its dates says nothing about who's in it. */
  isWhole: boolean
  /** The dates it got, which everyone in a class that's booked as a whole gets too. */
  added: string[]
  /** The dates that have another time now, also the cancelled ones. */
  moved: string[]
  /** Whether the dates were cancelled. */
  isCancelled: boolean
  /** Whether that leaves nothing ahead, so nobody can still get in. */
  isOver: boolean
  /** The cancelled dates where whoever booked was picking another time, which is over too. */
  waiting: string[]
  /** What the people in some of the dates hear, without the people. */
  messages: { type: string; eventIds: string[]; data: Record<string, unknown> }[]
  /** When it was made. Someone who joins a date after that has the new one already, and an answer is about that one. */
  changedAt: string
  /** The last booking whose dates were all reached. */
  after: string | null
  /** The bookings of the next parts, when they're known. */
  ahead: string[][]
}

/** How many parts are looked up at once. Finding the next booking reads every place in the dates. */
const partsAhead = 20

type Part = { part: AttendeeRow[]; next: Pick<Reach, "after" | "ahead"> | null }

/**
 * Reads the next bookings of a class that's booked as a whole, with their places in some dates. Its bookings say who's
 * in it, and they're far fewer than their places.
 */
async function readMembers(
  { config, db }: Engine,
  eventIds: readonly string[],
  { seriesId, after }: Pick<Reach, "seriesId" | "after">
): Promise<Part> {
  const most = Math.max(1, Math.floor(config.limits.rowsPerChange / Math.max(1, eventIds.length)))
  const found = await db.findMany<Pick<BookingRow, "id">>({
    model: bookingModel,
    where: [
      { field: "seriesId", value: seriesId },
      ...(after === null ? [] : [{ field: "id", operator: "gt" as const, value: after }])
    ],
    sortBy: { field: "id", direction: "asc" },
    limit: most + 1,
    select: ["id"]
  })
  const ids = found.slice(0, most).map(({ id }) => id)
  const theirs = await findIn<AttendeeRow>(db, attendeeModel, "bookingId", ids)
  return {
    part: theirs.filter(({ eventId }) => eventId !== null && eventIds.includes(eventId)),
    next: found.length > most ? { after: ids.at(-1)!, ahead: [] } : null
  }
}

/** Reads the next bookings in some dates, each with all of its places there. */
async function readPart(
  { config, db }: Engine,
  eventIds: readonly string[],
  { after, ahead }: Pick<Reach, "after" | "ahead">
): Promise<Part> {
  // Someone has one place in each date at most, so there's always one booking that fits.
  const most = Math.max(config.limits.rowsPerChange, eventIds.length)
  const placesAfter = async <Row>(last: string | null, limit: number, select?: (keyof AttendeeRow)[]) => {
    const rows = await db.findMany<Row & Pick<AttendeeRow, "bookingId">>({
      model: attendeeModel,
      where: [
        { field: "eventId", operator: "in", value: eventIds },
        { field: "role", value: "attendee" },
        ...(last === null ? [] : [{ field: "bookingId", operator: "gt" as const, value: last }])
      ],
      sortBy: [
        { field: "bookingId", direction: "asc" },
        { field: "id", direction: "asc" }
      ],
      limit: limit + 1,
      select
    })
    // The last booking can have more places than were read.
    const cutOff = rows.length > limit ? rows.at(-1)?.bookingId : undefined
    return { rows: rows.filter(({ bookingId }) => bookingId !== cutOff), isAll: cutOff === undefined }
  }

  const [known, ...others] = ahead
  if (known) {
    const theirs = await findIn<AttendeeRow>(db, attendeeModel, "bookingId", known)
    const part = theirs.filter(({ eventId }) => eventId !== null && eventIds.includes(eventId))
    return { part, next: { after: known.at(-1)!, ahead: others } }
  }
  const { rows: part, isAll } = await placesAfter<AttendeeRow>(after, most)
  const last = part.at(-1)?.bookingId ?? null
  if (isAll || last === null) {
    return { part, next: null }
  }
  const { rows } = await placesAfter(last, most * partsAhead, ["bookingId"])
  const sizes = [...groupsOf(rows, ({ bookingId }) => bookingId!)].map(([id, places]) => ({ id, size: places.length }))
  return { part, next: { after: last, ahead: inParts(sizes.slice(0, most), most) } }
}

/** Puts bookings together while their places fit in one part. */
function inParts(bookings: readonly { id: string; size: number }[], most: number): string[][] {
  const parts: string[][] = []
  let left = 0
  for (const { id, size } of bookings) {
    if (size > left) {
      parts.push([])
      left = most
    }
    parts.at(-1)!.push(id)
    left -= size
  }
  return parts
}

type OnDate = { date: HostedEvent; placed: Placed }

/** Who's part of an event and has no place that a host's yes to another time could be about. */
const withoutPlace = ["offered", "waitlisted", "invited"] as const satisfies readonly BookingStatus[]

/**
 * Gives people the times their dates have now. What a row says is looked at again when it's saved, so someone who gives
 * up their place at this moment doesn't get it back.
 */
function bringPeople(draft: Draft, places: readonly OnDate[], { isWhole, reason, changedAt }: Reach): void {
  if (places.length === 0) {
    return
  }
  const { now } = draft.engine
  const byEvent = new Map<string, { event: EventRow; ids: string[] }>()
  for (const { date, placed } of places) {
    const one = byEvent.get(date.event.id) ?? { event: date.event, ids: [] }
    one.ids.push(placed.place.id)
    byEvent.set(date.event.id, one)
  }
  const all = [...byEvent.values()]
  const on = all.filter(({ event }) => event.status === "scheduled")
  const change = (ids: string[], where: Where[], update: Partial<AttendeeRow>): WriteOperation => ({
    type: "updateMany",
    model: attendeeModel,
    where: [{ field: "id", operator: "in", value: ids }, ...where],
    update
  })
  const time = { attended: null, reason, updatedAt: now }
  const { proposedStartTime, proposedEndTime, answeredAt } = forgetOldTime
  const forgotten = { proposedStartTime, proposedEndTime, answeredAt }
  const since = new Date(changedAt)
  const hasPlace = { status: "confirmed", answerBy: null } as const
  draft.first.push(
    ...all.map(({ event: { startTime }, ids }) => change(ids, [], { startTime })),
    ...on.map(({ event: { startTime, endTime }, ids }) => {
      const isIn: Where = { field: "status", operator: "in", value: ["confirmed", "pending"] }
      const busy = { busyFrom: startTime, busyTo: endTime }
      return isWhole
        ? change(ids, [isIn, { field: "answer", operator: "in", value: ["yes", "maybe"] }], busy)
        : change(ids, [isIn, ...notRunOut(now)], { ...time, ...busy, ...hasPlace, endedBy: null, endedById: null })
    }),
    ...on.map(({ ids }) =>
      change(ids, [{ field: "status", operator: "in", value: isWhole ? partOfIt : withoutPlace }], time)
    ),
    change(
      on.flatMap(({ ids }) => ids),
      [
        { field: "status", operator: "in", value: isWhole ? partOfIt : ["confirmed", ...withoutPlace] },
        { field: "answeredAt", operator: "lte", value: since }
      ],
      forgotten
    )
  )
  for (const { date, placed } of places) {
    const { place } = placed
    const { event } = date
    const isIn = place.status === "confirmed" || place.status === "pending"
    Object.assign(place, { startTime: event.startTime })
    if (event.status === "scheduled" && isPartOfIt(place)) {
      const isBefore = place.answeredAt !== null && place.answeredAt <= since
      Object.assign(place, time, isIn && !isWhole ? hasPlace : {}, isBefore ? forgotten : {})
    }
  }
}

/** Lets the requests in dates that moved wait for their part. A host has agreed to all of them, so none runs out now. */
function keepRequests(draft: Draft, eventIds: readonly string[]): void {
  for (const eventId of eventIds) {
    changeForEveryone(draft, eventId, {
      where: [{ field: "status", value: "pending" }, ...notRunOut(draft.engine.now)],
      except: [],
      update: { answerBy: null }
    })
  }
}

/**
 * Frees people when dates of a class that's booked as a whole were cancelled. They're still in the class, and whoever
 * asked to join still waits, unless nothing is left to join.
 */
function freeMembers(draft: Draft, places: readonly OnDate[], { reason, by, isOver }: Reach): void {
  const { now } = draft.engine
  const free = { busyFrom: null, busyTo: null, updatedAt: now }
  const isIn = places.filter(({ placed }) => isPartOfIt(placed.place)).map(({ placed }) => placed)
  const asked = isOver ? isIn.filter(({ place }) => isHopeful(place)) : []
  if (isIn.length > 0) {
    draft.first.push({
      type: "updateMany",
      model: attendeeModel,
      where: [{ field: "id", operator: "in", value: isIn.map(({ place }) => place.id) }],
      update: free
    })
  }
  if (asked.length > 0) {
    const ending = noLonger({ reason, endedBy: by.changedBy, endedById: by.userId })
    const ids = unique(asked.map(({ booking }) => booking.id))
    const isAsked: Where = { field: "status", operator: "in", value: hopeful }
    draft.first.push(
      // Also on the dates that were cancelled before.
      {
        type: "updateMany",
        model: attendeeModel,
        where: [{ field: "bookingId", operator: "in", value: ids }, isAsked],
        update: { ...free, ...ending }
      },
      {
        type: "updateMany",
        model: bookingModel,
        where: [{ field: "id", operator: "in", value: ids }, isAsked],
        update: { ...ending, updatedAt: now }
      }
    )
    asked.forEach(({ place, booking }) => [place, booking].forEach((one) => Object.assign(one, ending)))
  }
}

/** Frees people whose dates were cancelled. Whoever still waited for a yes, or on a waitlist, never had a place. */
function freePeople(draft: Draft, places: readonly OnDate[], { reason, by, waiting }: Reach): void {
  const { now } = draft.engine
  const free = { busyFrom: null, busyTo: null, answerBy: null, updatedAt: now }
  const ending = { ...free, status: "cancelled", reason, endedBy: by.changedBy, endedById: by.userId } as const
  const idsWith = (isOne: (one: OnDate) => boolean) => places.filter(isOne).map(({ placed }) => placed.place.id)
  const isWaiting = ({ date, placed }: OnDate) => placed.place.status === "declined" && waiting.includes(date.event.id)
  const change = (ids: string[], status: AttendeeRow["status"][], update: Partial<AttendeeRow>) => {
    if (ids.length > 0) {
      draft.first.push({
        type: "updateMany",
        model: attendeeModel,
        where: [
          { field: "id", operator: "in", value: ids },
          { field: "status", operator: "in", value: status }
        ],
        update
      })
    }
  }
  change(
    idsWith(({ placed: { place } }) => place.status === "confirmed" || place.status === "invited"),
    ["confirmed", "invited"],
    free
  )
  const over = places.filter((one) => isHopeful(one.placed.place) || isWaiting(one))
  change(
    over.map(({ placed }) => placed.place.id),
    [...hopeful, "declined"],
    ending
  )
  over.forEach(({ placed }) => Object.assign(placed.place, ending))
}

/** Tells people whose request got its yes, since a host agreed to the time by picking it. */
async function tellConfirmed(draft: Draft, places: readonly OnDate[]): Promise<void> {
  if (places.length === 0) {
    return
  }
  const { engine } = draft
  const dates = new Map(places.map(({ date }) => [date.event.id, date]))
  const loaded = await loadAround(
    engine,
    [...dates.values()].map(({ event }) => event)
  )
  const directory = await readDirectory(
    engine,
    [...dates.values()].flatMap(({ hosts }) => hosts.map(({ userId }) => userId))
  )
  const byBooking = groupsOf(places, ({ placed }) => placed.booking)
  for (const [booking, theirs] of byBooking) {
    const events = theirs.flatMap(({ date, placed }): BookedEvent[] => {
      const known = loaded.find(({ event }) => event.id === date.event.id)
      // Everyone who asked for it has a place now.
      return known
        ? [
            {
              ...known,
              hosts: date.hosts,
              crowd: { ...known.crowd, coming: known.crowd.taken - known.crowd.offered },
              ...placed
            }
          ]
        : []
    })
    send(
      draft,
      "booking.confirmed",
      aboutConfirmed(
        engine,
        { booking, events, invitationComment: null },
        directory,
        events.map((one) => ({ loaded: one, before: { previousStatus: "pending" as const } }))
      )
    )
  }
}

/** Sends what a part of a change says to the people in it. The first part always goes out, for whoever else listens. */
function tell(draft: Draft, { after }: Reach, { type, data }: Reach["messages"][number], people: object[]): void {
  if (after === null || people.length > 0) {
    send(draft, type, { ...data, people })
  }
}

/** What someone starts with on a date that's added, unless they have a place in the class. */
const statusOnNew = { invited: "invited", offered: "waitlisted", waitlisted: "waitlisted" } as const

/** Gives the next people in a class that's booked as a whole a place on the dates it got. */
async function addPeople(
  draft: Draft,
  reach: Reach,
  loaded: LoadedSeries,
  dates: readonly HostedEvent[]
): Promise<void> {
  const { engine } = draft
  const { config, db, now } = engine
  const { seriesId, after, messages } = reach
  const most = Math.max(1, Math.floor(config.limits.rowsPerChange / Math.max(1, dates.length)))
  const found = await db.findMany<BookingRow>({
    model: bookingModel,
    where: [
      { field: "seriesId", value: seriesId },
      { field: "status", operator: "in", value: partOfIt },
      ...(after === null ? [] : [{ field: "id", operator: "gt" as const, value: after }]),
      ...notRunOut(now)
    ],
    sortBy: { field: "id", direction: "asc" },
    limit: most + 1
  })
  const bookings = found.slice(0, most)
  // Whoever joined since has a place on them already. Someone who was invited said the same about every date that was
  // left, so their latest one has it.
  const rows = await findIn<AttendeeRow>(
    db,
    attendeeModel,
    "bookingId",
    bookings.map(({ id }) => id),
    [
      { field: "eventId", operator: "in", value: dates.map(({ event }) => event.id), connector: "OR" },
      { field: "status", value: "invited", connector: "OR" }
    ]
  )
  const joined = bookings.flatMap((booking) => {
    const theirs = rows.filter(({ bookingId }) => bookingId === booking.id)
    const missing = dates.filter(({ event }) => !theirs.some(({ eventId }) => eventId === event.id))
    const [said] = theirs
      .filter(({ answer }) => answer !== null)
      .sort((a, b) => b.startTime.getTime() - a.startTime.getTime())
    const events = missing.map((date) => {
      const status = statusOnNew[booking.status as keyof typeof statusOnNew] ?? "confirmed"
      const one = addPlace(draft, { ...inNoCrowd(date), series: loaded }, booking, { status, takesNumber: false })
      const { requestId, answerBy, waitNumber } = booking
      if (waitNumber !== null) {
        changePlace(draft, one.place, { waitNumber })
      }
      if (booking.status === "pending") {
        changePlace(draft, one.place, { status: "pending", requestId, answerBy })
      } else if (booking.status === "offered") {
        changePlace(draft, one.place, { status: "offered", answerBy, answer: null, answeredAt: null })
      } else if (said && booking.status === "invited") {
        const { answer, comment, answeredAt } = said
        changePlace(draft, one.place, { answer, comment, answeredAt })
      }
      return one
    })
    const [first, ...others] = events
    return first ? [toPersonIn(engine, [first, ...others])] : []
  })
  messages.forEach((message) => tell(draft, reach, message, joined))
  if (found.length > most) {
    send(draft, "change.continue", { ...reach, after: bookings.at(-1)!.id } satisfies Reach)
  }
}

const inNoCrowd = (date: HostedEvent): LoadedEvent => ({
  ...date,
  series: null,
  crowd: emptyCrowd(0),
  maker: null,
  place: null,
  booking: null,
  ahead: 0,
  ranOut: null
})

/** Does what a change to a series means for the next people in its dates, and leaves the others for another run. */
export async function reachPeople(
  draft: Draft,
  reach: Reach,
  loaded: LoadedSeries,
  dates: readonly HostedEvent[]
): Promise<void> {
  if (reach.added.length > 0) {
    await addPeople(draft, reach, loaded, dates)
    return
  }
  const { engine } = draft
  const { messages, moved, isWhole, isCancelled, waiting } = reach
  const isFirst = reach.after === null
  const byId = new Map(dates.map((date) => [date.event.id, date]))
  const eventIds = unique([...moved, ...messages.flatMap((message) => message.eventIds)]).filter((id) => byId.has(id))
  const { part, next } =
    eventIds.length === 0 ? { part: [], next: null } : await (isWhole ? readMembers : readPart)(engine, eventIds, reach)
  const isOld = ({ place }: Placed) => isFirst || place.createdAt <= new Date(reach.changedAt)
  const places = (await withBookings(engine, part, isWhole ? loaded.series : null))
    .filter(isOld)
    .map((placed): OnDate => ({ date: byId.get(placed.place.eventId ?? "")!, placed }))
    .sort((a, b) => a.date.event.startTime.getTime() - b.date.event.startTime.getTime())
  places.forEach(({ date, placed }) => endIfRunOut(placed.place, { event: date.event, series: loaded }, engine.now))
  const isReached = ({ date, placed: { place } }: OnDate) =>
    isPartOfIt(place) || (place.status === "declined" && waiting.includes(date.event.id))
  const told = places.filter(isReached)
  const before = new Map(told.map(({ placed: { place } }) => [place.id, place.status as BookingStatus]))
  if (isCancelled) {
    const free = isWhole ? freeMembers : freePeople
    free(draft, places, reach)
  } else {
    bringPeople(
      draft,
      places.filter(({ date }) => moved.includes(date.event.id)),
      reach
    )
  }

  const booked = told.map(({ date, placed }): BookedEvent => ({
    ...inNoCrowd(date),
    series: isWhole ? loaded : null,
    ...placed
  }))
  // One of these dates can have been cancelled since, and then that's what its people hear.
  const open = isCancelled ? booked : booked.filter((one) => isPartOfIt(toPlaceStatus(one)))
  for (const message of messages) {
    const theirs = open.filter(({ event }) => message.eventIds.includes(event.id))
    const people = [...groupsOf(theirs, ({ booking }) => booking.id).values()].flatMap((all) => {
      const [first, ...others] = all
      const previous = isCancelled
        ? { previousStatus: firstStatus(all.map(({ place }) => before.get(place.id)).filter(isPresent)) }
        : {}
      return first ? [{ ...toPersonIn(engine, [first, ...others]), ...previous }] : []
    })
    tell(draft, reach, message, people)
  }
  const isConfirmed = ({ date, placed: { place } }: OnDate) =>
    !isCancelled && before.get(place.id) === "pending" && moved.includes(date.event.id) && place.status === "confirmed"
  await tellConfirmed(draft, told.filter(isConfirmed))
  if (next !== null) {
    if (isFirst && !isCancelled && !isWhole) {
      keepRequests(draft, moved)
    }
    send(draft, "change.continue", { ...reach, ...next } satisfies Reach)
  }
}

/** Goes on with a change to a series, for the people it hasn't reached yet. */
export async function continueChange(engine: Engine, reach: Reach): Promise<void> {
  const { id, seriesId, after, by, added, moved, isCancelled } = reach
  const logKey = `reach:${id}:${after}`
  await makeChange(
    engine,
    async (draft) => {
      // A message can come twice, and nobody hears the same thing twice for that.
      const [done, [loaded]] = await Promise.all([
        engine.db.findOne({ model: logModel, where: [{ field: "logKey", value: logKey }], select: ["id"] }),
        loadSeries(engine, [seriesId])
      ])
      if (done || !loaded) {
        return
      }
      const eventIds = unique([...added, ...moved, ...reach.messages.flatMap((message) => message.eventIds)])
      const events = await findIn<EventRow>(engine.db, eventModel, "id", eventIds)
      const dates = await loadHosts(engine, events)
      // One that came back since has everyone in it again.
      const still = dates.filter(({ event }) => !isCancelled || event.status === "cancelled")
      log(draft, logKey, { type: "reached", seriesId })
      // Nobody can move or cancel one of the dates while this goes by when they are.
      logSeries(draft, loaded.series, "reached")
      await reachPeople(draft, reach, loaded, still)
    },
    by
  )
}
