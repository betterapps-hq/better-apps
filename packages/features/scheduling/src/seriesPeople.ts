// What a change to a series does to the people in its dates: when they're busy, and what they hear. The dates and their
// hosts change at once. Very many people can be in them, so those follow a part at a time.
import type { Where, WriteOperation } from "better-apps"
import { changeForEveryone, log, logSeries, makeChange, send, type Draft } from "./change.js"
import { findIn, groupsOf, isPresent, unique, type Engine } from "./engine.js"
import {
  endIfRunOut,
  forgetOldTime,
  isPartOfIt,
  loadAround,
  loadHosts,
  loadSeries,
  notRunOut,
  readDirectory,
  withBookings,
  type BookedEvent,
  type HostedEvent,
  type Placed
} from "./load.js"
import { aboutBooking, toPersonIn } from "./messages.js"
import type { BookingStatus } from "./records.js"
import { attendeeModel, eventModel, logModel, type AttendeeRow, type EventRow } from "./schema.js"
import { firstStatus, toPlaceStatus } from "./views.js"

/** What a change to a series still has to do for the people in its dates. It's kept as JSON between two parts. */
export type Reach = {
  /** Which change it is. */
  id: string
  seriesId: string
  by: Draft["by"]
  reason: string | null
  /** The dates that have another time now, also the cancelled ones. */
  moved: string[]
  /** Whether the dates were cancelled. */
  isCancelled: boolean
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

const nobody = { coming: 0, taken: 0, most: 0 }

/** How many parts are looked up at once. Finding the next booking reads every place in the dates. */
const partsAhead = 20

/** Reads the next bookings in some dates, each with all of its places there. */
async function readPart(
  { config, db }: Engine,
  eventIds: readonly string[],
  { after, ahead }: Pick<Reach, "after" | "ahead">
): Promise<{ part: AttendeeRow[]; next: Pick<Reach, "after" | "ahead"> | null }> {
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

/**
 * Gives people the times their dates have now. What a row says is looked at again when it's saved, so someone who gives
 * up their place at this moment doesn't get it back.
 */
function bringPeople(draft: Draft, places: readonly OnDate[], { reason, changedAt }: Reach): void {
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
  draft.first.push(
    ...all.map(({ event: { startTime }, ids }) => change(ids, [], { startTime })),
    ...on.map(({ event: { startTime, endTime }, ids }) =>
      change(ids, [{ field: "status", operator: "in", value: ["confirmed", "pending"] }, ...notRunOut(now)], {
        ...time,
        status: "confirmed",
        endedBy: null,
        endedById: null,
        answerBy: null,
        busyFrom: startTime,
        busyTo: endTime
      })
    ),
    ...on.map(({ ids }) => change(ids, [{ field: "status", value: "invited" }], time)),
    change(
      on.flatMap(({ ids }) => ids),
      [
        { field: "status", operator: "in", value: ["confirmed", "invited"] },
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
    if (event.status === "scheduled" && (isIn || place.status === "invited")) {
      const isBefore = place.answeredAt !== null && place.answeredAt <= since
      Object.assign(place, time, isIn ? { status: "confirmed", answerBy: null } : {}, isBefore ? forgotten : {})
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

/** Frees people whose dates were cancelled. Whoever still waited for a yes never had a place. */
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
  const over = places.filter((one) => one.placed.place.status === "pending" || isWaiting(one))
  change(
    over.map(({ placed }) => placed.place.id),
    ["pending", "declined"],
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
        ? [{ ...known, hosts: date.hosts, crowd: { ...known.crowd, coming: known.crowd.taken }, ...placed }]
        : []
    })
    send(
      draft,
      "booking.confirmed",
      aboutBooking(
        engine,
        { booking, events, invitationComment: null },
        directory,
        events.map((one) => ({ loaded: one, before: { previousStatus: "pending" as const } }))
      )
    )
  }
}

/** Does what a change to a series means for the next people in its dates, and leaves the others for another run. */
export async function reachPeople(draft: Draft, reach: Reach, dates: readonly HostedEvent[]): Promise<void> {
  const { engine } = draft
  const { messages, moved, isCancelled, waiting } = reach
  const isFirst = reach.after === null
  const byId = new Map(dates.map((date) => [date.event.id, date]))
  const eventIds = unique([...moved, ...messages.flatMap((message) => message.eventIds)]).filter((id) => byId.has(id))
  const { part, next } = eventIds.length === 0 ? { part: [], next: null } : await readPart(engine, eventIds, reach)
  const isOld = ({ place }: Placed) => isFirst || place.createdAt <= new Date(reach.changedAt)
  const places = (await withBookings(engine, part))
    .filter(isOld)
    .map((placed): OnDate => ({ date: byId.get(placed.place.eventId ?? "")!, placed }))
    .sort((a, b) => a.date.event.startTime.getTime() - b.date.event.startTime.getTime())
  places.forEach(({ date, placed }) => endIfRunOut(placed.place, date.event, engine.now))
  const isReached = ({ date, placed: { place } }: OnDate) =>
    isPartOfIt(place) || (place.status === "declined" && waiting.includes(date.event.id))
  const told = places.filter(isReached)
  const before = new Map(told.map(({ placed: { place } }) => [place.id, place.status as BookingStatus]))
  if (isCancelled) {
    freePeople(draft, places, reach)
  } else {
    bringPeople(
      draft,
      places.filter(({ date }) => moved.includes(date.event.id)),
      reach
    )
  }

  const booked = told.map(({ date, placed }): BookedEvent => ({
    ...date,
    series: null,
    crowd: nobody,
    maker: null,
    ranOut: false,
    ...placed
  }))
  // One of these dates can have been cancelled since, and then that's what its people hear.
  const open = isCancelled ? booked : booked.filter((one) => isPartOfIt(toPlaceStatus(one)))
  for (const { type, eventIds: about, data } of messages) {
    const theirs = open.filter(({ event }) => about.includes(event.id))
    const people = [...groupsOf(theirs, ({ booking }) => booking.id).values()].flatMap((all) => {
      const [first, ...others] = all
      const previous = isCancelled
        ? { previousStatus: firstStatus(all.map(({ place }) => before.get(place.id)).filter(isPresent)) }
        : {}
      return first ? [{ ...toPersonIn(engine, [first, ...others]), ...previous }] : []
    })
    if (isFirst || people.length > 0) {
      send(draft, type, { ...data, people })
    }
  }
  const isConfirmed = ({ date, placed: { place } }: OnDate) =>
    !isCancelled && before.get(place.id) === "pending" && moved.includes(date.event.id) && place.status === "confirmed"
  await tellConfirmed(draft, told.filter(isConfirmed))
  if (next !== null) {
    if (isFirst && !isCancelled) {
      keepRequests(draft, moved)
    }
    send(draft, "change.continue", { ...reach, ...next } satisfies Reach)
  }
}

/** Goes on with a change to a series, for the people it hasn't reached yet. */
export async function continueChange(engine: Engine, reach: Reach): Promise<void> {
  const { id, seriesId, after, by, isCancelled } = reach
  const logKey = `reach:${id}:${after}`
  await makeChange(
    engine,
    async (draft) => {
      // A message can come twice, and nobody hears the same thing twice for that.
      const [done, [loaded]] = await Promise.all([
        engine.db.findOne({ model: logModel, where: [{ field: "logKey", value: logKey }], select: ["id"] }),
        loadSeries(engine.db, [seriesId])
      ])
      if (done || !loaded) {
        return
      }
      const eventIds = unique([...reach.moved, ...reach.messages.flatMap((message) => message.eventIds)])
      const events = await findIn<EventRow>(engine.db, eventModel, "id", eventIds)
      const dates = await loadHosts(engine, events)
      // One that came back since has everyone in it again.
      const still = dates.filter(({ event }) => !isCancelled || event.status === "cancelled")
      log(draft, logKey, { type: "reached", seriesId })
      // Nobody can move or cancel one of the dates while this goes by when they are.
      logSeries(draft, loaded.series, "reached")
      await reachPeople(draft, reach, still)
    },
    by
  )
}
