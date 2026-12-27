// The lists. Each is one query for everything the caller can see: their own, what they host, and what the app's rule
// lets through. So the database never gives a row that has to be left out.
import type { RelatedWhere, Where } from "better-apps"
import {
  canBookEvent,
  eventViewer,
  inOrgOf,
  modelOf,
  openListed,
  showBooking,
  showEvent,
  showsOneOf,
  standingsIn,
  waysToSee,
  withSeries,
  type SeenRows,
  type ShownBooking,
  type WaysIn
} from "./access.js"
import { withoutUndefined, type Config } from "./config.js"
import { canCreateEvent } from "./createEvent.js"
import { fillPage } from "./cursor.js"
import { engineOf, findIn, orgOf, requireActor, unique, type Context, type Engine } from "./engine.js"
import { asList, ofEvent, startingAt, startsFor, whereAnswer, whereOf } from "./filters.js"
import type { Parsed } from "./inputs.js"
import { isWhole, loadListed, notRunOut, partOfIt, peopleIn, readDirectory } from "./load.js"
import { minute } from "./localTime.js"
import { namedIn, withOrgOfNamed } from "./namedOrg.js"
import type { BookingStatus, EventSeries, EventStatus, ScheduledEvent, Viewer } from "./records.js"
import { attendeeModel, seriesModel, type AttendeeRow, type EventRow, type SeriesRow } from "./schema.js"
import { showSeries } from "./seriesAccess.js"
import { statusInSeries, toPlaceStatus } from "./views.js"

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
    starts: startsFor({ start: start?.getTime(), end: to?.getTime() }),
    ends: start ? [{ field: "endTime", operator: "gt", value: start }] : []
  }
}

type Finding<Row, Shown> = {
  /** What it's sorted by. */
  time: keyof Row & string
  /** When what's in it starts. */
  starts?: readonly Where[]
  /** What the list has once, however many rows are about it. */
  distinct?: keyof Row & string
  /** Ways to find the rows by an index, of which every row matches one. */
  waysIn?: WaysIn | undefined
  /** Whether what's near is looked at first, since there can be far more than a page further away. */
  isNearFirst?: boolean
  where: Where[]
  /** What the list has for each row, or `null` for one that turns out not to belong in it. */
  show: (rows: readonly Row[]) => Promise<(Shown | null)[]>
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

async function findPage<Row extends { id: string }, Shown>(
  engine: Engine,
  rows: SeenRows,
  { time, starts = [], distinct, waysIn, isNearFirst = false, where, show }: Finding<Row, Shown>,
  input: ListInput
): Promise<{ page: Shown[]; cursor: string | null }> {
  const { orgId, mine, cursor, limit, direction = "asc", seriesId, eventTypeId, resourceId } = input
  const isNamed = seriesId !== undefined || ("eventId" in input && input.eventId !== undefined)
  const hasEventType = eventTypeId === undefined ? input.hasEventType : true
  const isPlaced = resourceId !== undefined
  const waysWith = await waysToSee(engine, rows, { orgId, isMine: mine, isNamed, hasEventType, isPlaced })
  type Asked = Parameters<Parameters<typeof fillPage<Row, Shown>>[0]["read"]>
  const find = async (times: readonly Where[], [after, count]: Asked) => {
    const matchAny = waysWith(times, waysIn)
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
          limit: count
        })
  }
  const read = async (...asked: Asked) => {
    const [after, count] = asked
    const isNear = isNearFirst ? whereNear(input, after?.time, engine.now) : null
    const first = isNear ? await find([...starts, isNear], asked) : []
    return first.length === count ? first : find(starts, asked)
  }
  return fillPage({ read, show, timeOf: (row: Row) => row[time] as Date, cursor, limit })
}

const filterOf = ({ hostId, eventTypeId, hasEventType, seriesId, resourceId, metadata }: ListInput) =>
  withoutUndefined({ hostId, eventTypeId, hasEventType, seriesId, resourceId, metadata })

type Searched = Parsed<"listEvents"> | Parsed<"listSeries">

/** What both a list of events and one of series can ask for, besides what's in `metadata` and the like. */
const whereListed = ({ search, updatedAfter }: Searched, status: readonly EventStatus[]): Where[] => [
  { field: "status", operator: "in", value: status },
  ...(updatedAfter ? [{ field: "updatedAt", operator: "gt" as const, value: updatedAfter }] : []),
  ...(search ? containsIn(["title", "description"], search) : [])
]

/** Finds the organization of a list of events or series. A visitor has nothing of their own, so they have to name one. */
async function withOrg<Input extends Searched>(engine: Engine, input: Input): Promise<Input> {
  if (!engine.trusted && input.orgId === undefined && !namedIn(input)) {
    requireActor(engine)
  }
  return withOrgOfNamed(engine, input)
}

export type EventPage = {
  events: (ScheduledEvent & { viewer: Viewer })[]
  /** Whether the caller can make an event that they host themselves. */
  canCreate: boolean
  cursor: string | null
}

export async function listEvents(config: Config, context: Context, asked: Parsed<"listEvents">): Promise<EventPage> {
  const engine = engineOf(config, context)
  const input = await withOrg(engine, asked)
  const { status = ["scheduled"], orgId } = input
  const canCreate = await canCreateEvent(engine, orgId ?? orgOf(engine.actor))
  const filters = whereOf(filterOf(input), "event")
  if (!filters || status.length === 0) {
    return { events: [], canCreate, cursor: null }
  }
  const { starts, ends } = whereTime(input, engine.now)
  const show = async (rows: readonly EventRow[]) => {
    const opened = await openListed(engine, rows, orgId)
    return Promise.all(
      opened.map(async (one) => {
        const event = showEvent(one.loaded, one.directory, one.standing)
        // A request that ran out is over, also before its timer has saved that.
        if (!status.includes(event.status) || !showsOneOf(event, input.resourceId)) {
          return null
        }
        return { ...event, viewer: eventViewer(engine, { ...one, canBook: await canBookEvent(engine, one) }) }
      })
    )
  }
  const where = [...ends, ...filters, ...whereListed(input, status)]
  const { page, cursor } = await findPage(engine, "event", { time: "startTime", starts, where, show }, input)
  return { events: page, canCreate, cursor }
}

export type SeriesPage = { series: (EventSeries & { viewer: Viewer })[]; cursor: string | null }

/**
 * Lists what repeats, each once. It goes by the first date, and leaves out what's over before the time that's asked.
 */
export async function listSeries(config: Config, context: Context, asked: Parsed<"listSeries">): Promise<SeriesPage> {
  const engine = engineOf(config, context)
  const input = await withOrg(engine, asked)
  const { status = ["scheduled"], orgId, to } = input
  const filters = whereOf(filterOf(input), "series")
  if (!filters || status.length === 0) {
    return { series: [], cursor: null }
  }
  const start = startOf(input, engine.now)
  const where = [
    ...(start ? [{ field: "lastStartTime", operator: "gt" as const, value: start }] : []),
    ...(to ? [{ field: "firstStartTime", operator: "lt" as const, value: to }] : []),
    ...filters,
    ...whereListed(input, status)
  ]
  const show = async (rows: readonly SeriesRow[]) => {
    const shown = new Map((await showSeries(engine, orgId, rows)).map((one) => [one.series.id, one]))
    return rows.map(({ id }) => {
      const one = shown.get(id)
      return one && showsOneOf(one.series, input.resourceId) ? { ...one.series, viewer: one.viewer } : null
    })
  }
  const { page, cursor } = await findPage(engine, "series", { time: "firstStartTime", where, show }, input)
  return { series: page, cursor }
}

const ofBooking = (...matches: Where[]): RelatedWhere => ({ field: "bookingId", matches })

/** A booking for a series as a whole. */
const isForWhole: Where = { field: "seriesId", operator: "ne", value: null }

/** Finds the other rows first, since few match. */
const areFew = (where: RelatedWhere): Where => ({ ...where, isMany: false })

/** Looks up the other row of each one, since very many match. */
const areMany = (where: RelatedWhere): Where => ({ ...where, isMany: true })

/** What a status goes by besides the one that's saved: the event, or in a series as a whole the series. */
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
  const isOver = [[isLate], ...(isUnanswered ? [[isUnanswered]] : [])]
  const open = partOfIt.filter(isAsked)
  const others = partOfIt.filter((one) => one !== "pending")
  return [
    ...(open.length > 0 ? [[isOneOf(open), isOn, ...notRunOut(now)]] : []),
    ...(isAsked("declined") ? [[isOneOf(["declined"])], [isOneOf(["pending"]), { anyOf: isOver }]] : []),
    ...(isAsked("cancelled")
      ? [
          [isOneOf(["cancelled"])],
          [isOneOf(others), { anyOf: [[isOff], ...isOver] }],
          [isOneOf(["pending"]), isOff, ...notRunOut(now)]
        ]
      : [])
  ]
}

const eventIs = (value: EventStatus, ...more: Where[]): Where => ofEvent({ field: "status", value }, ...more)
const seriesIs = (value: EventStatus): Where => ({ field: "seriesId", matches: [{ field: "status", value }] })

/** Whether every one of some series is only booked as a whole. */
async function areWhole({ db }: Engine, seriesId: ListInput["seriesId"]): Promise<boolean> {
  const ids = unique(asList(seriesId ?? []))
  const isWholeSeries: Where = { field: "bookedAsWhole", value: true }
  const found = await findIn<Pick<SeriesRow, "id">>(db, seriesModel, "id", ids, [isWholeSeries], ["id"])
  return ids.length > 0 && found.length === ids.length
}

/**
 * The ways to find the places with one of some statuses, in some series when they're named. Few have another one than
 * `confirmed`, so an index finds those. A confirmed place is off when its event is, or once nobody answered the request
 * that it came along to. Whoever is in a series as a whole has what their booking says, or nothing when the series is
 * off.
 */
function waysToFind(asked: readonly BookingStatus[], seriesIds: readonly string[] | undefined, now: Date): WaysIn {
  const isConfirmed: Where = { field: "status", value: "confirmed" }
  const saved = unique<BookingStatus>([
    ...asked,
    ...(asked.includes("declined") ? (["pending"] as const) : []),
    ...(asked.includes("cancelled") ? partOfIt.filter((one) => one !== "confirmed") : [])
  ])
  const isOff: Where = { field: "status", value: "cancelled" }
  const isOneOf = (field: "id" | "seriesId"): Where[] =>
    seriesIds ? [{ field, operator: "in", value: seriesIds }] : []
  return (orgId) => {
    const inOrg: Where = { field: "orgId", value: orgId }
    const onDate = (...matches: Where[]) => ofEvent(inOrg, ...isOneOf("seriesId"), ...matches)
    const inWhole = (booking: Where, ...series: Where[]) =>
      areFew(ofBooking(areFew({ field: "seriesId", matches: [inOrg, ...isOneOf("id"), ...series] }), booking))
    const isUnanswered: Where = {
      from: attendeeModel,
      field: "eventId",
      matches: [inOrg, { field: "status", value: "pending" }, { field: "answerBy", operator: "lte", value: now }]
    }
    return [
      // One for each status, since an index has the places with one of them in the order that they start.
      ...saved.map((value): Where[] => [seriesIds ? onDate() : inOrg, { field: "status", value }]),
      [inWhole({ field: "status", operator: "in", value: saved })],
      ...(asked.includes("cancelled")
        ? [[isConfirmed, areFew(onDate(isOff))], [isConfirmed, onDate(isUnanswered)], [inWhole(isConfirmed, isOff)]]
        : [])
    ]
  }
}

/** The ways to find what was booked from an event type. An organization has few of those, and can have few bookings. */
const waysByType: WaysIn = (orgId) => {
  const inOrg: Where = { field: "orgId", value: orgId }
  return [[ofEvent(inOrg, areFew({ field: "eventTypeId", matches: [inOrg] }))]]
}

/**
 * The ways to find the bookings that match. Someone has one for many dates, so the bookings with a date at that time are
 * found first, by an index alone, and each is looked at once.
 */
const waysByBooking =
  (matches: readonly Where[]): WaysIn =>
  (orgId, starts) => {
    const inOrg: Where = { field: "orgId", value: orgId }
    return [
      [inOrgOf(orgId), ofBooking(...matches, { from: attendeeModel, field: "bookingId", matches: [inOrg, ...starts] })]
    ]
  }

/**
 * Finds the bookings with a date of one of these statuses, in some series when they're named. For a series as a whole,
 * the booking says it, whatever happened to one of the dates.
 */
async function whereStatus(
  engine: Engine,
  { status, seriesId }: Pick<Parsed<"listBookings">, "status" | "seriesId">
): Promise<{ where: Where[]; waysIn?: WaysIn }> {
  const { now } = engine
  const ofSeries: Where[] =
    seriesId === undefined ? [] : [{ field: "seriesId", operator: "in", value: asList(seriesId) }]
  const inSeries = ofSeries.length > 0 ? [ofEvent(...ofSeries)] : []
  if (status === undefined) {
    return { where: inSeries }
  }
  const asWhole = waysToShow(status, { isOn: seriesIs("scheduled"), isOff: seriesIs("cancelled") }, now)
  if (seriesId !== undefined && (await areWhole(engine, seriesId))) {
    // The bookings are found first, since they're far fewer than everyone on each date.
    return { where: [ofBooking(...ofSeries, { anyOf: asWhole })] }
  }
  const byDate = waysToShow(
    status,
    {
      isOn: eventIs("scheduled"),
      isOff: eventIs(
        "cancelled",
        { field: "endedBy", value: null, connector: "OR" },
        { field: "endedBy", operator: "ne", value: "noAnswer", connector: "OR" }
      ),
      isUnanswered: eventIs("cancelled", { field: "endedBy", value: "noAnswer" })
    },
    now
  )
  const isShown: Where = {
    anyOf: [
      [{ anyOf: byDate }, ofBooking({ field: "seriesId", value: null })],
      [ofBooking(isForWhole, { anyOf: asWhole })]
    ]
  }
  return status.includes("confirmed")
    ? { where: [...inSeries, isShown] }
    : // Each way starts from the dates that it's about, and not from every date.
      { where: [...inSeries.map(areMany), isShown], waysIn: waysToFind(status, seriesId && asList(seriesId), now) }
}

export type BookingPage = { bookings: ShownBooking[]; cursor: string | null }

export async function listBookings(
  config: Config,
  context: Context,
  asked: Parsed<"listBookings">
): Promise<BookingPage> {
  const engine = engineOf(config, context)
  if (!engine.trusted) {
    requireActor(engine)
  }
  const input = await withOrgOfNamed(engine, asked)
  const { search, status, answer, updatedAfter, eventId, additionalFields, mine } = input
  const { seriesId, ...others } = filterOf(input)
  const filters = whereOf(others, "place")
  const answers = whereOf(withoutUndefined({ additionalFields }), "place")
  if (!filters || !answers || [status, answer, seriesId].some((some) => Array.isArray(some) && some.length === 0)) {
    return { bookings: [], cursor: null }
  }
  const { starts, ends } = whereTime(input, engine.now)
  const { where, waysIn } = await whereStatus(engine, input)
  const aboutBooking = [
    ...answers.flatMap(({ matches = [] }) => matches),
    ...(search === undefined ? [] : containsIn(["name", "email"], search))
  ]
  const byType = input.hasEventType ? waysByType : undefined
  const byWhat = aboutBooking.length > 0 ? waysByBooking(aboutBooking) : byType
  // Someone's own, a host's, or those of a series or an event type are few enough to look at each.
  const isAboutAll = Object.keys(filterOf(input)).every((name) => name === "hasEventType")
  const show = async (rows: readonly AttendeeRow[]) => {
    const loaded = (await loadListed(engine, rows, { isLatestFirst: input.direction === "desc" }))
      // One that ran out is declined, also before its timer has saved that.
      .filter((one) => {
        const has = isWhole(one.booking)
          ? [statusInSeries(one)]
          : one.events.map((event) => toPlaceStatus(event).status)
        return status === undefined || has.some((own) => status.includes(own))
      })
    const dates = loaded.flatMap(({ events }) => events)
    const directory = await readDirectory(engine, peopleIn(dates))
    const standings = await standingsIn(engine, dates, directory)
    const opened = await withSeries(
      engine,
      loaded.map((booking) => ({
        ...booking,
        directory,
        standings: booking.events.map((event) => standings[dates.indexOf(event)]!)
      })),
      directory
    )
    const shown = opened
      .map((booking) => showBooking(engine, booking))
      .filter(({ events }) => events.some((event) => showsOneOf(event, input.resourceId)))
    const byId = new Map<string | null, ShownBooking>(shown.map((one) => [one.booking.id, one]))
    return rows.map(({ bookingId }) => byId.get(bookingId) ?? null)
  }
  const { page, cursor } = await findPage<AttendeeRow, ShownBooking>(
    engine,
    "place",
    {
      time: "startTime",
      starts,
      distinct: "bookingId",
      waysIn: eventId === undefined ? (waysIn ?? (isAboutAll ? byWhat : undefined)) : undefined,
      // Few places are someone's own, on one date, or found by a name.
      isNearFirst: !mine && eventId === undefined && search === undefined,
      where: [
        { field: "role", value: "attendee" },
        ...(ends.length > 0 ? [{ field: "eventId", matches: ends }] : []),
        ...(eventId === undefined ? [] : [{ field: "eventId", value: eventId }]),
        ...where,
        ...(answer ? [whereAnswer(answer)] : []),
        ...filters,
        ...(updatedAfter ? [{ field: "updatedAt", operator: "gt" as const, value: updatedAfter }] : []),
        ...(aboutBooking.length > 0 ? [ofBooking(...aboutBooking)] : [])
      ],
      show
    },
    input
  )
  return { bookings: page, cursor }
}
