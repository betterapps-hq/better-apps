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
  type SeenRows,
  type ShownBooking
} from "./access.js"
import { withoutUndefined, type Config } from "./config.js"
import { canCreateEvent } from "./createEvent.js"
import { decodeCursor, pageLimit, toPage } from "./cursor.js"
import { engineOf, orgOf, requireActor, unique, type Context, type Engine } from "./engine.js"
import { whereAnswer, whereOf } from "./filters.js"
import type { Parsed } from "./inputs.js"
import { longestEvent } from "./limits.js"
import { loadAround, loadListed, notRunOut, partOfIt, peopleIn, readDirectory } from "./load.js"
import { minute } from "./localTime.js"
import type { BookingStatus, EventSeries, EventStatus, ScheduledEvent, Viewer } from "./records.js"
import type { AttendeeRow, EventRow, SeriesRow } from "./schema.js"
import { showSeries } from "./seriesAccess.js"
import { toPlaceStatus } from "./views.js"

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

async function findPage<Row extends { id: string }>(
  engine: Engine,
  rows: SeenRows,
  /** What it's sorted by. */
  time: keyof Row & string,
  { orgId, mine, cursor, limit, direction = "asc", ...input }: ListInput,
  where: Where[],
  /** What the list has once, however many rows are about it. */
  distinct?: keyof Row & string
): Promise<{ page: Row[]; cursor: string | null }> {
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const isNamed = input.seriesId !== undefined || ("eventId" in input && input.eventId !== undefined)
  const matchAny = await waysToSee(engine, rows, { orgId, isMine: mine, isNamed })
  if (matchAny.length === 0) {
    return { page: [], cursor: null }
  }
  const found = await engine.db.findMany<Row>({
    model: modelOf[rows],
    where,
    matchAny,
    distinct,
    sortBy: [
      { field: time, direction },
      { field: "id", direction }
    ],
    after: after && { [time]: after.time, id: after.id },
    limit: pageLimit(limit) + 1
  })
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
  const { page, cursor } = await findPage<EventRow>(engine, "event", "startTime", input, [
    ...starts,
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
  const { page, cursor } = await findPage<SeriesRow>(engine, "series", "firstStartTime", input, [
    ...(start ? [{ field: "lastStartTime", operator: "gt" as const, value: start }] : []),
    ...(to ? [{ field: "firstStartTime", operator: "lt" as const, value: to }] : []),
    ...filters,
    ...whereListed(input, status)
  ])
  const shown = await showSeries(engine, orgId, page)
  return { series: shown.map(({ series, viewer }) => ({ ...series, viewer })), cursor }
}

/**
 * The status someone has on a date: their own, or `cancelled` when they were still in a whole event that was. A request
 * that ran out is `declined`, also before that's saved. Written as what has to be true of every row, and one list of
 * which something has to be.
 */
function whereStatus(status: readonly BookingStatus[] | undefined, now: Date): Where[] {
  if (status === undefined) {
    return []
  }
  const ranOut: Where = { field: "answerBy", operator: "lte", value: now }
  const nobodyAnswered: Where = {
    field: "eventId",
    matches: [
      { field: "status", value: "cancelled" },
      { field: "endedBy", value: "noAnswer" }
    ]
  }
  const eventIs = (value: EventStatus): Where => ({ field: "eventId", matches: [{ field: "status", value }] })
  const either = (...where: Where[]): Where[] => where.map((one) => ({ ...one, connector: "OR" }))
  const isAsked = (one: BookingStatus) => status.includes(one)
  if (!isAsked("cancelled")) {
    const isIn = partOfIt.some(isAsked)
    const isOn = isIn ? [eventIs("scheduled")] : []
    return isAsked("declined")
      ? [
          { field: "status", operator: "in", value: unique([...status, "pending"]) },
          ...either({ field: "status", value: "declined" }, ranOut, nobodyAnswered, ...isOn)
        ]
      : [{ field: "status", operator: "in", value: status }, ...isOn, ...notRunOut(now)]
  }
  const others = partOfIt.filter((one) => !isAsked(one))
  return [
    ...(isAsked("declined") ? [] : [{ field: "status", operator: "ne" as const, value: "declined" }]),
    ...(others.length > 0
      ? either(
          { field: "status", operator: "not_in", value: others },
          eventIs("cancelled"),
          ...(isAsked("declined") ? [ranOut] : [])
        )
      : [])
  ]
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
  const { search, status, answer, updatedAfter, eventId, additionalFields } = input
  const filters = whereOf({ ...filterOf(input), ...withoutUndefined({ additionalFields }) }, "place")
  if (!filters || status?.length === 0 || answer?.length === 0) {
    return { bookings: [], cursor: null }
  }
  const { starts, ends } = whereTime(input, engine.now)
  const { page, cursor } = await findPage<AttendeeRow>(
    engine,
    "place",
    "startTime",
    input,
    [
      { field: "role", value: "attendee" },
      ...starts,
      ...(ends.length > 0 ? [{ field: "eventId", matches: ends }] : []),
      ...(eventId === undefined ? [] : [{ field: "eventId", value: eventId }]),
      ...whereStatus(status, engine.now),
      ...(answer ? [whereAnswer(answer)] : []),
      ...filters,
      ...(updatedAfter ? [{ field: "updatedAt", operator: "gt" as const, value: updatedAfter }] : []),
      ...(search ? [{ field: "bookingId", matches: containsIn(["name", "email"], search) }] : [])
    ],
    "bookingId"
  )
  const loaded = (await loadListed(engine, page, { isLatestFirst: input.direction === "desc" }))
    // One that ran out is declined, also before its timer has saved that.
    .filter(({ events }) => events.some((event) => status?.includes(toPlaceStatus(event).status) ?? true))
  const dates = loaded.flatMap(({ events }) => events)
  const directory = await readDirectory(engine, peopleIn(dates))
  const standings = await standingsIn(engine, dates, directory)
  return {
    bookings: loaded.map((booking) =>
      showBooking(engine, {
        ...booking,
        directory,
        standings: booking.events.map((event) => standings[dates.indexOf(event)]!)
      })
    ),
    cursor
  }
}
