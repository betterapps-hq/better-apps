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
import { engineOf, findIn, orgOf, requireActor, unique, type Context, type Engine } from "./engine.js"
import { asList, ofEvent, startingAt, together, whereAnswer, whereOf } from "./filters.js"
import type { Parsed } from "./inputs.js"
import { longestEvent } from "./limits.js"
import { isWhole, loadAround, loadListed, notRunOut, partOfIt, peopleIn, readDirectory } from "./load.js"
import { minute } from "./localTime.js"
import type { BookingStatus, EventSeries, EventStatus, ScheduledEvent, Viewer } from "./records.js"
import { seriesModel, type AttendeeRow, type EventRow, type SeriesRow } from "./schema.js"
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
  /**
   * Ways of which every row has to match one. With `isSplit`, whoever can see everything gets a query for each, which an
   * index finds its rows by.
   */
  anyWay?: readonly Where[][] | undefined
  isSplit?: boolean | undefined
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
  { time, starts = [], distinct, anyWay = [[]], isSplit = false, isNearFirst = false }: Finding<Row>,
  input: ListInput,
  where: Where[]
): Promise<{ page: Row[]; cursor: string | null }> {
  const { orgId, mine, cursor, limit, direction = "asc", seriesId } = input
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const isNamed = seriesId !== undefined || ("eventId" in input && input.eventId !== undefined)
  const waysWith = await waysToSee(engine, rows, { orgId, isMine: mine, isNamed })
  const split = isSplit ? anyWay : [together(anyWay)]
  const find = async (times: readonly Where[]) => {
    const matchAny = waysWith(times, split)
    return matchAny.length === 0
      ? []
      : engine.db.findMany<Row>({
          model: modelOf[rows],
          where: [...times, ...startingAt(rows, where, times)],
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

const filterOf = ({ hostId, eventTypeId, seriesId, resourceId, data }: ListInput) =>
  withoutUndefined({ hostId, eventTypeId, seriesId, resourceId, data })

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

const ofBooking = (...matches: Where[]): Where => ({ field: "bookingId", matches })

/** What a status goes by besides the one that's saved: the event, or in a class as a whole the class. */
type Around = {
  isOn: Where
  /** Whether it was cancelled, other than for a request that nobody answered. */
  isOff: Where
  /** Whether it was cancelled since nobody answered the request for it. */
  isUnanswered?: Where
}

/**
 * The ways to show one of some statuses. Someone who's still in something that was cancelled shows `cancelled`. A
 * request that ran out shows `declined`, also before that's saved, and whoever came along to it `cancelled`. So does a
 * place from the waitlist that nobody confirmed. When a waitlist closes, that's worked out from its event's time, which
 * a query can't do, so its people have their old status here until the timer runs a moment later.
 */
function waysToShow(asked: readonly BookingStatus[], { isOn, isOff, isUnanswered }: Around, now: Date): Where[][] {
  const isAsked = (one: BookingStatus) => asked.includes(one)
  const isOneOf = (value: readonly BookingStatus[]): Where => ({ field: "status", operator: "in", value })
  const isLate: Where = { field: "answerBy", operator: "lte", value: now }
  const isOver = isUnanswered ? [isLate, isUnanswered] : [isLate]
  const open = partOfIt.filter(isAsked)
  const others = partOfIt.filter((one) => one !== "pending")
  return [
    ...(open.length > 0 ? [[isOneOf(open), isOn, ...notRunOut(now)]] : []),
    ...(isAsked("declined") ? [[isOneOf(["declined"])], ...isOver.map((is) => [isOneOf(["pending"]), is])] : []),
    ...(isAsked("cancelled")
      ? [
          [isOneOf(["cancelled"])],
          [isOneOf(partOfIt), isOff, ...notRunOut(now)],
          ...isOver.map((is) => [isOneOf(others), is])
        ]
      : [])
  ]
}

const seriesIs = (value: EventStatus): Where => ({ field: "seriesId", matches: [{ field: "status", value }] })

/** Whether every one of some series is a class that's only booked as a whole. */
async function areWhole({ db }: Engine, seriesId: ListInput["seriesId"]): Promise<boolean> {
  const ids = unique(asList(seriesId ?? []))
  const isWholeClass: Where = { field: "bookedAsWhole", value: true }
  const found = await findIn<Pick<SeriesRow, "id">>(db, seriesModel, "id", ids, [isWholeClass], ["id"])
  return ids.length > 0 && found.length === ids.length
}

/**
 * Finds the bookings with a date of one of these statuses, in some series when they're named. For a class as a whole,
 * the booking says it, whatever happened to one of the dates. Few have another status than `confirmed`, so each way to
 * have it is split off then, which an index finds far sooner than it reads everyone.
 */
async function whereStatus(
  engine: Engine,
  { status, seriesId }: Pick<Parsed<"listBookings">, "status" | "seriesId">
): Promise<{ where: Where[]; anyWay?: Where[][]; isSplit?: boolean }> {
  const { now } = engine
  const isNamed = seriesId !== undefined
  const inSeries = whereOf(withoutUndefined({ seriesId }), "place") ?? []
  if (status === undefined) {
    return { where: inSeries }
  }
  const asWhole = waysToShow(status, { isOn: seriesIs("scheduled"), isOff: seriesIs("cancelled") }, now)
  if (isNamed && (await areWhole(engine, seriesId))) {
    // The bookings are found first, since they're far fewer than everyone on each date.
    return { where: [ofBooking({ field: "seriesId", operator: "in", value: asList(seriesId) }, { anyOf: asWhole })] }
  }
  // Its series is named here too, so the few events that were cancelled are found first, and not everyone in all of them.
  const ofNamed: Where[] = isNamed ? [{ field: "seriesId", operator: "in", value: asList(seriesId) }] : []
  const eventIs = (value: EventStatus, ...more: Where[]) => ofEvent(...ofNamed, { field: "status", value }, ...more)
  const byDate = waysToShow(
    status,
    {
      isOn: eventIs("scheduled"),
      isOff: eventIs("cancelled", {
        anyOf: [[{ field: "endedBy", value: null }], [{ field: "endedBy", operator: "ne", value: "noAnswer" }]]
      }),
      isUnanswered: eventIs("cancelled", { field: "endedBy", value: "noAnswer" })
    },
    now
  )
  const isAlone = ofBooking({ field: "seriesId", value: null })
  const ofDates = byDate.map((way) => [...way, isAlone])
  const inClass = (of: Where) => ofBooking(of, { anyOf: asWhole })
  if (isNamed) {
    const ways = [...ofDates, [inClass({ field: "seriesId", operator: "in", value: asList(seriesId) })]]
    // The series goes with each way then. Someone's own bookings are found by who they are, and not by the class.
    return status.includes("confirmed")
      ? { where: inSeries, anyWay: ways }
      : { where: [], anyWay: ways.map((way) => [...inSeries, ...way]), isSplit: true }
  }
  const isInAny = inClass({ field: "seriesId", operator: "ne", value: null })
  // Nothing but the event says that it's cancelled, so for a whole organization that's no faster on its own.
  if (status.includes("confirmed") || status.includes("cancelled")) {
    return { where: [], anyWay: [...ofDates, [isInAny]] }
  }
  // Everyone in a class as a whole has their booking's status on its dates ahead, and keeps what they had on the others.
  const saved = status.includes("declined") ? unique<BookingStatus>([...status, "pending"]) : status
  const ways = [
    ...ofDates,
    [{ field: "status", operator: "in" as const, value: saved }, isInAny],
    [{ field: "startTime", operator: "lte" as const, value: now }, isInAny]
  ]
  return { where: [], anyWay: ways, isSplit: true }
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
  const { seriesId, ...others } = filterOf(input)
  const filters = whereOf({ ...others, ...withoutUndefined({ additionalFields }) }, "place")
  if (!filters || [status, answer, seriesId].some((some) => Array.isArray(some) && some.length === 0)) {
    return { bookings: [], cursor: null }
  }
  const { starts, ends } = whereTime(input, engine.now)
  const { where, anyWay, isSplit } = await whereStatus(engine, input)
  const { page, cursor } = await findPage<AttendeeRow>(
    engine,
    "place",
    {
      time: "startTime",
      starts,
      distinct: "bookingId",
      anyWay,
      isSplit,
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
