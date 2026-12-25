// The lists. Each is one query for everything the caller can see: their own, what they host, and what the app's rule
// lets through. So the database never gives a row that has to be left out.
import type { Where } from "better-apps"
import {
  canBookEvent,
  eventViewer,
  modelOf,
  ownPlacesIn,
  showBooking,
  showEvent,
  standingsIn,
  waysToSee,
  withClasses,
  type SeenRows,
  type ShownBooking
} from "./access.js"
import { withoutUndefined, type Config } from "./config.js"
import { canCreateEvent } from "./createEvent.js"
import { decodeCursor, pageLimit, toPage } from "./cursor.js"
import { engineOf, orgOf, requireActor, unique, type Context, type Engine } from "./engine.js"
import { asList, ofEvent, startingAt, whereAnswer, whereOf } from "./filters.js"
import type { Parsed } from "./inputs.js"
import { longestEvent } from "./limits.js"
import { isWhole, loadAround, loadListed, notRunOut, partOfIt, peopleIn, readDirectory } from "./load.js"
import { minute } from "./localTime.js"
import type { BookingStatus, EventSeries, EventStatus, ScheduledEvent, Viewer } from "./records.js"
import type { AttendeeRow, EventRow, SeriesRow } from "./schema.js"
import { showSeries } from "./seriesAccess.js"
import { statusInClass, toPlaceStatus } from "./views.js"

type ListInput = Parsed<"listBookings"> | Parsed<"listEvents"> | Parsed<"listSeries">

/** Text anywhere in one of some fields, in capitals or not. */
const containsIn = (fields: readonly string[], value: string): Where[] =>
  fields.map((field) => ({ field, operator: "contains", value, mode: "insensitive", connector: "OR" }))

/** When a list begins. The latest first starts at the end, so there it's everything there was. */
const startOf = ({ from, direction }: ListInput, now: Date) => from ?? (direction === "desc" ? undefined : now)

/** What's on in a stretch of time. It goes by when something starts too, since that's what the indexes are by. */
function whereTime(input: ListInput, now: Date): { starts: Where[]; ends: Where[] } {
  const { to } = input
  const start = startOf(input, now)
  return {
    starts: [
      ...(start
        ? [
            {
              field: "startTime",
              operator: "gte" as const,
              value: new Date(start.getTime() - longestEvent * minute)
            }
          ]
        : []),
      ...(to ? [{ field: "startTime", operator: "lt" as const, value: to }] : [])
    ],
    ends: start ? [{ field: "endTime", operator: "gt", value: start }] : []
  }
}

type Finding<Row> = {
  /** What it's sorted by. */
  time: keyof Row & string
  /** When what's in it starts. */
  starts?: readonly Where[]
  /** What the list has once, however many rows are about it. */
  distinct?: keyof Row & string
  /** The ways a row can match, besides who sees it. */
  ways?: readonly Where[][]
  /** Whether what's near is looked at first, since there can be far more than a page further away. */
  isNearFirst?: boolean
}

/** How far a list looks first. Someone busy has more than a page of bookings in that time. */
const near = 7 * 24 * 60 * minute

/** Only what's near the start of a page, or `null` when that's all of the list. */
function whereNear({ from, to, direction }: ListInput, after: Date | undefined, now: Date): Where | null {
  const isBack = direction === "desc"
  const [start, end] = isBack ? [after ?? to, from] : [after ?? from ?? now, to]
  if (!start) {
    return null
  }
  const until = new Date(start.getTime() + (isBack ? -near : near))
  const isAll = end !== undefined && (isBack ? end >= until : end <= until)
  return isAll ? null : { field: "startTime", operator: isBack ? "gte" : "lt", value: until }
}

async function findPage<Row extends { id: string }>(
  engine: Engine,
  rows: SeenRows,
  { time, starts = [], distinct, ways = [[]], isNearFirst = false }: Finding<Row>,
  input: ListInput,
  where: Where[]
): Promise<{ page: Row[]; cursor: string | null }> {
  const { orgId, mine, cursor, limit, direction = "asc", seriesId } = input
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const isNamed = seriesId !== undefined || ("eventId" in input && input.eventId !== undefined)
  const waysWith = await waysToSee(engine, rows, { orgId, isMine: mine, isNamed })
  const find = async (times: readonly Where[]) => {
    const matchAny = waysWith(times).flatMap((seen) => ways.map((way) => [...seen, ...way]))
    return matchAny.length === 0
      ? []
      : engine.db.findMany<Row>({
          model: modelOf[rows],
          where: rows === "place" ? startingAt(where, times) : [...times, ...where],
          matchAny,
          distinct,
          sortBy: [
            { field: time, direction },
            { field: "id", direction }
          ],
          after: after && { [time]: after.time, id: after.id },
          limit: pageLimit(limit) + 1
        })
  }
  const isNear = isNearFirst ? whereNear(input, after?.time, engine.now) : null
  const first = isNear ? await find([...starts, isNear]) : []
  const found = first.length > pageLimit(limit) ? first : await find(starts)
  return toPage(found, limit, (row) => row[time] as Date)
}

const filterOf = ({ hostId, eventTypeId, seriesId, data }: ListInput) =>
  withoutUndefined({ hostId, eventTypeId, seriesId, data })

type Searched = Parsed<"listEvents"> | Parsed<"listSeries">

/** What both a list of events and one of series can ask for, besides what's in `data` and the like. */
const whereListed = ({ search, updatedAfter }: Searched, status: readonly EventStatus[]): Where[] => [
  { field: "status", operator: "in", value: status },
  ...(updatedAfter ? [{ field: "updatedAt", operator: "gt" as const, value: updatedAfter }] : []),
  ...(search ? containsIn(["title", "description"], search) : [])
]

/** A visitor can look at what an organization has for everyone, and has nothing of their own. */
function requireSomewhere(engine: Engine, { orgId }: Searched): void {
  if (!engine.trusted && orgId === undefined) {
    requireActor(engine)
  }
}

export type EventPage = {
  events: (ScheduledEvent & { viewer: Viewer })[]
  /** Whether the caller can make an event that they host themselves. */
  canCreate: boolean
  cursor: string | null
}

export async function listEvents(config: Config, context: Context, input: Parsed<"listEvents">): Promise<EventPage> {
  const engine = engineOf(config, context)
  const { status = ["scheduled"], orgId } = input
  requireSomewhere(engine, input)
  const canCreate = await canCreateEvent(engine, orgId ?? orgOf(engine.actor))
  const filters = whereOf(filterOf(input), "event")
  if (!filters || status.length === 0) {
    return { events: [], canCreate, cursor: null }
  }
  const { starts, ends } = whereTime(input, engine.now)
  const { page, cursor } = await findPage<EventRow>(engine, "event", { time: "startTime", starts }, input, [
    ...ends,
    ...filters,
    ...whereListed(input, status)
  ])
  // A request that ran out is over, also before its timer has saved that.
  const around = await loadAround(engine, page, ownPlacesIn(engine, orgId, { isForPage: true }))
  const loaded = around.filter(({ event }) => status.includes(event.status))
  const directory = await readDirectory(engine, peopleIn(loaded))
  const standings = await standingsIn(engine, loaded, directory)
  const events = await Promise.all(
    loaded.map(async (event, index) => {
      const opened = { loaded: event, directory, standing: standings[index]! }
      const viewer = eventViewer(engine, { ...opened, canBook: await canBookEvent(engine, opened) })
      return { ...showEvent(event, directory, opened.standing), viewer }
    })
  )
  return { events, canCreate, cursor }
}

export type SeriesPage = { series: (EventSeries & { viewer: Viewer })[]; cursor: string | null }

/** Lists what repeats, each once. It goes by the first date, and leaves out what's over before the time that's asked. */
export async function listSeries(config: Config, context: Context, input: Parsed<"listSeries">): Promise<SeriesPage> {
  const engine = engineOf(config, context)
  const { status = ["scheduled"], orgId, to } = input
  requireSomewhere(engine, input)
  const filters = whereOf(filterOf(input), "series")
  if (!filters || status.length === 0) {
    return { series: [], cursor: null }
  }
  const start = startOf(input, engine.now)
  const { page, cursor } = await findPage<SeriesRow>(engine, "series", { time: "firstStartTime" }, input, [
    ...(start ? [{ field: "lastStartTime", operator: "gt" as const, value: start }] : []),
    ...(to ? [{ field: "firstStartTime", operator: "lt" as const, value: to }] : []),
    ...filters,
    ...whereListed(input, status)
  ])
  const shown = await showSeries(engine, orgId, page)
  return { series: shown.map(({ series, viewer }) => ({ ...series, viewer })), cursor }
}

const either = (...where: Where[]): Where[] => where.map((one) => ({ ...one, connector: "OR" }))
const eventIs = (value: EventStatus): Where => ofEvent({ field: "status", value })
const seriesIs = (value: EventStatus): Where => ({ field: "seriesId", matches: [{ field: "status", value }] })
const ofBooking = (...matches: Where[]): Where => ({ field: "bookingId", matches })

/**
 * Each way someone can have one of these statuses on a date: their own, or `cancelled` when they were still in something
 * that was. A request that ran out is `declined`, also before that's saved. In a class as a whole the booking says it,
 * whatever happened to the date. Each way names the statuses it's about, so the database reads only those rows.
 */
function waysToHave(status: readonly BookingStatus[], now: Date): Where[][] {
  const ranOut: Where = { field: "answerBy", operator: "lte", value: now }
  const nobodyAnswered = ofEvent({ field: "status", value: "cancelled" }, { field: "endedBy", value: "noAnswer" })
  const isOn = ofEvent(
    ...either(
      { field: "status", value: "scheduled" },
      { field: "seriesId", matches: [{ field: "bookedAsWhole", value: true }] }
    )
  )
  const isAsked = (one: BookingStatus) => status.includes(one)
  const isOneOf = (value: readonly BookingStatus[]): Where => ({ field: "status", operator: "in", value })
  const open = partOfIt.filter(isAsked)
  return [
    ...(open.length > 0 ? [[isOneOf(open), isOn, ...notRunOut(now)]] : []),
    ...(isAsked("declined")
      ? [[isOneOf(["declined", "pending"]), ...either({ field: "status", value: "declined" }, ranOut, nobodyAnswered)]]
      : []),
    ...(isAsked("cancelled") ? [[isOneOf(["cancelled"])], [isOneOf(partOfIt), eventIs("cancelled")]] : [])
  ]
}

/**
 * Finds the bookings with a date of one of these statuses. For a class as a whole, the booking has to have it: when one
 * date is cancelled, everyone is still in the class.
 */
function whereStatus(
  status: readonly BookingStatus[],
  seriesId: ListInput["seriesId"],
  now: Date
): { ways: Where[][]; where: Where[] } {
  const isAsked = (one: BookingStatus) => status.includes(one)
  const isDeclined = isAsked("declined")
  // Only a booking of a class as a whole has a status, a series and a time to answer by.
  const has = either(
    { field: "status", value: null },
    { field: "status", operator: "in", value: isDeclined ? unique([...status, "pending"]) : status },
    ...(isAsked("cancelled") ? [seriesIs("cancelled")] : [])
  )
  const isOn = either(
    { field: "seriesId", value: null },
    seriesIs("scheduled"),
    ...(isDeclined ? [{ field: "status", value: "declined" }] : [])
  )
  const hasRunOut = either(
    { field: "status", value: null },
    { field: "status", operator: "ne", value: "pending" },
    { field: "answerBy", operator: "lte", value: now }
  )
  // On a date that started, someone in a class as a whole keeps what they had then. In a class that's named, the
  // bookings are found first, since they're far fewer than everyone on each date.
  const isInClass: Where =
    seriesId === undefined
      ? { field: "seriesId", operator: "ne", value: null }
      : { field: "seriesId", operator: "in", value: asList(seriesId) }
  const whereStarted: Where[] = [
    { field: "startTime", operator: "lte", value: now },
    ofBooking(isInClass, ...(seriesId === undefined ? [] : has))
  ]
  return {
    ways: [...waysToHave(status, now), whereStarted],
    where: [
      ofBooking(...has),
      ...(isAsked("cancelled") ? [] : [ofBooking(...isOn)]),
      ...(isAsked("pending") === isDeclined ? [] : [ofBooking(...(isDeclined ? hasRunOut : notRunOut(now)))])
    ]
  }
}

export type BookingPage = { bookings: ShownBooking[]; cursor: string | null }

export async function listBookings(
  config: Config,
  context: Context,
  input: Parsed<"listBookings">
): Promise<BookingPage> {
  const engine = engineOf(config, context)
  if (!engine.trusted) {
    requireActor(engine)
  }
  const { search, status, answer, updatedAfter, eventId, additionalFields, mine } = input
  const filters = whereOf({ ...filterOf(input), ...withoutUndefined({ additionalFields }) }, "place")
  if (!filters || status?.length === 0 || answer?.length === 0) {
    return { bookings: [], cursor: null }
  }
  const { starts, ends } = whereTime(input, engine.now)
  const { ways, where } = status === undefined ? { where: [] } : whereStatus(status, input.seriesId, engine.now)
  const { page, cursor } = await findPage<AttendeeRow>(
    engine,
    "place",
    {
      time: "startTime",
      starts,
      distinct: "bookingId",
      ways,
      // Few places are someone's own, on one date, or found by a name.
      isNearFirst: !mine && eventId === undefined && search === undefined
    },
    input,
    [
      { field: "role", value: "attendee" },
      ...(ends.length > 0 ? [{ field: "eventId", matches: ends }] : []),
      ...(eventId === undefined ? [] : [{ field: "eventId", value: eventId }]),
      ...where,
      ...(answer ? [whereAnswer(answer)] : []),
      ...filters,
      ...(updatedAfter ? [{ field: "updatedAt", operator: "gt" as const, value: updatedAfter }] : []),
      ...(search ? [{ field: "bookingId", matches: containsIn(["name", "email"], search) }] : [])
    ]
  )
  const loaded = (await loadListed(engine, page, { isLatestFirst: input.direction === "desc" }))
    // One that ran out is declined, also before its timer has saved that.
    .filter((one) => {
      const has = isWhole(one.booking) ? [statusInClass(one)] : one.events.map((event) => toPlaceStatus(event).status)
      return status === undefined || has.some((own) => status.includes(own))
    })
  const dates = loaded.flatMap(({ events }) => events)
  const directory = await readDirectory(engine, peopleIn(dates))
  const standings = await standingsIn(engine, dates, directory)
  const opened = await withClasses(
    engine,
    loaded.map((booking) => ({
      ...booking,
      directory,
      standings: booking.events.map((event) => standings[dates.indexOf(event)]!)
    })),
    directory
  )
  return { bookings: opened.map((booking) => showBooking(engine, booking)), cursor }
}
