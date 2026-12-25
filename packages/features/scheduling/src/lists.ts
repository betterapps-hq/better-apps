// The lists. Each is one query for everything the caller can see: their own, what they host, and what the app's rule
// lets through. So the database never gives a row that has to be left out.
import type { Where } from "better-apps"
import {
  canBookEvent,
  eventViewer,
  ownPlacesIn,
  showBooking,
  showEvent,
  standingsIn,
  waysToSee,
  type ShownBooking
} from "./access.js"
import { withoutUndefined, type Config } from "./config.js"
import { canCreateEvent } from "./createEvent.js"
import { decodeCursor, pageLimit, toPage } from "./cursor.js"
import { engineOf, orgOf, requireActor, unique, type Context, type Engine } from "./engine.js"
import { whereAnswer, whereOf, type FilteredRows } from "./filters.js"
import type { Parsed } from "./inputs.js"
import { longestEvent } from "./limits.js"
import { loadAround, loadPlaces, partOfIt, peopleIn, readDirectory } from "./load.js"
import { minute } from "./localTime.js"
import type { BookingStatus, EventStatus, ScheduledEvent, Viewer } from "./records.js"
import { attendeeModel, eventModel, type AttendeeRow, type EventRow } from "./schema.js"
import { toPlaceStatus } from "./views.js"

type ListInput = Parsed<"listBookings"> | Parsed<"listEvents">

/** Text anywhere in one of some fields, in capitals or not. */
const containsIn = (fields: readonly string[], value: string): Where[] =>
  fields.map((field) => ({ field, operator: "contains", value, mode: "insensitive", connector: "OR" }))

/** What's on in a stretch of time. It goes by when something starts too, since that's what the indexes are by. */
function whereTime({ from, to, direction }: ListInput, now: Date): { starts: Where[]; ends: Where[] } {
  // The latest first starts at the end, so there it's everything there was.
  const start = from ?? (direction === "desc" ? undefined : now)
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

async function findPage<Row extends { id: string; startTime: Date }>(
  engine: Engine,
  rows: Exclude<FilteredRows, "eventType">,
  { orgId, mine, cursor, limit, direction = "asc" }: ListInput,
  where: Where[]
): Promise<{ page: Row[]; cursor: string | null }> {
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const matchAny = await waysToSee(engine, rows, { orgId, isMine: mine })
  if (matchAny.length === 0) {
    return { page: [], cursor: null }
  }
  const found = await engine.db.findMany<Row>({
    model: rows === "event" ? eventModel : attendeeModel,
    where,
    matchAny,
    sortBy: [
      { field: "startTime", direction },
      { field: "id", direction }
    ],
    after: after && { startTime: after.time, id: after.id },
    limit: pageLimit(limit) + 1
  })
  return toPage(found, limit, ({ startTime }) => startTime)
}

const filterOf = ({ hostId, eventTypeId, data }: ListInput) => withoutUndefined({ hostId, eventTypeId, data })

export type EventPage = {
  events: (ScheduledEvent & { viewer: Viewer })[]
  /** Whether the caller can make an event that they host themselves. */
  canCreate: boolean
  cursor: string | null
}

export async function listEvents(config: Config, context: Context, input: Parsed<"listEvents">): Promise<EventPage> {
  const engine = engineOf(config, context)
  const { search, status = ["scheduled"], updatedAfter, orgId } = input
  if (!engine.trusted && orgId === undefined) {
    // A visitor can look at what an organization has for everyone, and has nothing of their own.
    requireActor(engine)
  }
  const canCreate = await canCreateEvent(engine, orgId ?? orgOf(engine.actor))
  const filters = whereOf(filterOf(input), "event")
  if (!filters || status.length === 0) {
    return { events: [], canCreate, cursor: null }
  }
  const { starts, ends } = whereTime(input, engine.now)
  const { page, cursor } = await findPage<EventRow>(engine, "event", input, [
    ...starts,
    ...ends,
    { field: "status", operator: "in", value: status },
    ...filters,
    ...(updatedAfter ? [{ field: "updatedAt", operator: "gt" as const, value: updatedAfter }] : []),
    ...(search ? containsIn(["title", "description"], search) : [])
  ])
  // A request that ran out is over, also before its timer has saved that.
  const around = await loadAround(engine, page, ownPlacesIn(engine, orgId))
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
      : [{ field: "status", operator: "in", value: status }, ...isOn]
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
  const { page, cursor } = await findPage<AttendeeRow>(engine, "place", input, [
    { field: "role", value: "attendee" },
    ...starts,
    ...(ends.length > 0 ? [{ field: "eventId", matches: ends }] : []),
    ...(eventId === undefined ? [] : [{ field: "eventId", value: eventId }]),
    ...whereStatus(status, engine.now),
    ...(answer ? [whereAnswer(answer)] : []),
    ...filters,
    ...(updatedAfter ? [{ field: "updatedAt", operator: "gt" as const, value: updatedAfter }] : []),
    ...(search ? [{ field: "bookingId", matches: containsIn(["name", "email"], search) }] : [])
  ])
  const loaded = (await loadPlaces(engine, page))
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
