// Reading what was sent about one record: to one destination, or to all that an organization has.
import { largestPage, pageCursor, pageSize, type CursorPosition, type DatabaseAdapter, type Where } from "better-apps"
import { readOwner } from "./access.js"
import type { DeliveryPage } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { toDeliveries } from "./delivery.js"
import type { Parsed } from "./inputs.js"
import {
  deliveryModel,
  destinationModel,
  eventSubjectModel,
  type DeliveryRow,
  type DestinationRow,
  type EventSubjectRow
} from "./schema.js"
import { after, latestOf, minuteMs } from "./times.js"
import { is, isBefore, isFrom, isIn } from "./where.js"

type Filter = Omit<Parsed<"listSubjectDeliveries">, "orgId" | "allOrgs">
type FoundPage = { page: DeliveryRow[]; cursor: string | null }

/**
 * What a cursor of this log has. A list that starts from the events has the id of an event's row about the record, and
 * of the last of the event's deliveries on the page. One that starts from the deliveries has the id of one, and no more.
 */
const cursorFields = { createdAt: { type: "date" }, id: { type: "string" }, deliveryId: { type: "string" } } as const
type Start = CursorPosition<typeof cursorFields>

const cursorOf = ({ direction = "desc" }: Filter) => pageCursor(`webhooks.subjectLog ${direction}`, cursorFields)
const sizeOf = ({ limit = pageSize }: Filter): number => Math.min(limit, largestPage)

/** A side with no more rows than this is short enough to go through all of it for one page. */
const shortLength = 1000

const isAbout = ({ subjectType, subjectId }: Filter): Where[] => [
  is("subjectId", subjectId),
  is("subjectType", subjectType)
]

/** When something can have been sent to these destinations, within what was asked for. */
function isInTime(destinations: readonly [DestinationRow, ...DestinationRow[]], { from, to }: Filter): Where[] {
  const first = destinations.reduce(
    (oldest, { createdAt }) => (createdAt < oldest ? createdAt : oldest),
    destinations[0].createdAt
  )
  // Nothing was before the first of them was there, give or take what the clocks of two servers differ.
  const earliest = after(first, -minuteMs)
  return [isFrom("createdAt", from ? latestOf(from, earliest) : earliest), ...(to ? [isBefore("createdAt", to)] : [])]
}

/** Deliveries to some destinations, with one of the statuses that were asked for. */
const isWanted = (destinations: readonly DestinationRow[], { status }: Filter): Where[] => [
  isIn(
    "destinationId",
    destinations.map(({ id }) => id)
  ),
  ...(status ? [isIn("status", status)] : [])
]

/** Rows whose event has a row like this in another table. Each row is checked for one, so few have to be found. */
const hasEventWith = (from: string, matches: readonly Where[]): Where => ({
  field: "eventId",
  isMany: true,
  matches: [{ from, field: "eventId", isMany: true, matches }]
})

async function isLong(db: DatabaseAdapter, model: string, where: readonly Where[]): Promise<boolean> {
  const [more] = await db.findMany({ model, where, select: ["id"], offset: shortLength, limit: 1 })
  return more !== undefined
}

/**
 * Whether to start from the events about the record, and look for those that the destinations got. The other way is to
 * start from what they got, and look for what's about the record. A database can't tell which of them is short, and going
 * through the long one takes seconds when only a few match.
 */
async function startsFromEvents(
  db: DatabaseAdapter,
  destinations: readonly [DestinationRow, ...DestinationRow[]],
  filter: Filter
): Promise<boolean> {
  const isThen = isInTime(destinations, filter)
  if (!(await isLong(db, eventSubjectModel, [...isAbout(filter), ...isThen]))) {
    return true
  }
  // Most of what's sent arrives, so little of so much is missing.
  const isMissing = filter.status && !filter.status.includes("delivered")
  return !isMissing && (await isLong(db, deliveryModel, [...isWanted(destinations, filter), ...isThen]))
}

/** Goes through what these destinations got or wait for, for what's about the record. */
async function readFromDeliveries(
  db: DatabaseAdapter,
  destinations: readonly [DestinationRow, ...DestinationRow[]],
  filter: Filter,
  start: Start | null
): Promise<FoundPage> {
  const { direction = "desc" } = filter
  const size = sizeOf(filter)
  const rows = await db.findMany<DeliveryRow>({
    model: deliveryModel,
    where: [
      ...isWanted(destinations, filter),
      ...isInTime(destinations, filter),
      hasEventWith(eventSubjectModel, isAbout(filter))
    ],
    sortBy: [
      { field: "createdAt", direction },
      { field: "id", direction }
    ],
    after: start ? { createdAt: start.createdAt, id: start.id } : undefined,
    limit: size + 1
  })
  const page = rows.slice(0, size)
  const last = page.at(-1)
  const isMore = rows.length > size && last
  return { page, cursor: isMore ? cursorOf(filter).encode({ ...last, deliveryId: "" }) : null }
}

/** Goes through the events about the record, for those that these destinations got or wait for. */
async function readFromEvents(
  db: DatabaseAdapter,
  destinations: readonly [DestinationRow, ...DestinationRow[]],
  filter: Filter,
  start: Start | null
): Promise<FoundPage> {
  const { direction = "desc" } = filter
  const size = sizeOf(filter)
  // An event can go to several destinations, so a page can end halfway through one.
  const [halfway, next] = await Promise.all([
    start
      ? db.findMany<EventSubjectRow>({ model: eventSubjectModel, where: [is("id", start.id), ...isAbout(filter)] })
      : [],
    db.findMany<EventSubjectRow>({
      model: eventSubjectModel,
      where: [
        ...isAbout(filter),
        ...isInTime(destinations, filter),
        hasEventWith(deliveryModel, isWanted(destinations, filter))
      ],
      sortBy: [
        { field: "createdAt", direction },
        { field: "id", direction }
      ],
      after: start ? { createdAt: start.createdAt, id: start.id } : undefined,
      limit: size + 1
    })
  ])
  const events = [...halfway, ...next]
  if (events.length === 0) {
    return { page: [], cursor: null }
  }
  const placeOf = new Map(events.map(({ eventId }, index) => [eventId, index]))
  const found = await db.findMany<DeliveryRow>({
    model: deliveryModel,
    where: [isIn("eventId", [...placeOf.keys()]), ...isWanted(destinations, filter)]
  })
  const rows = found
    .map((row) => ({ row, place: placeOf.get(row.eventId)! }))
    .filter(({ row, place }) => halfway.length === 0 || place > 0 || row.id > start!.deliveryId)
    .sort((one, other) => one.place - other.place || (one.row.id < other.row.id ? -1 : 1))
  const page = rows.slice(0, size)
  const last = page.at(-1)
  const lastEvent = last && events[last.place]
  return {
    page: page.map(({ row }) => row),
    cursor:
      rows.length > size && last && lastEvent
        ? cursorOf(filter).encode({ createdAt: lastEvent.createdAt, id: lastEvent.id, deliveryId: last.row.id })
        : null
  }
}

/** Reads a page of what was sent to some destinations about one record, and what still waits. */
export async function readSubjectLog(
  db: DatabaseAdapter,
  destinations: readonly DestinationRow[],
  filter: Filter
): Promise<DeliveryPage> {
  const [first, ...others] = destinations
  if (!first) {
    return { deliveries: [], cursor: null }
  }
  const all = [first, ...others] as const
  const start = filter.cursor === undefined ? null : cursorOf(filter).decode(filter.cursor)
  // The pages of one list all start from the same side, which its cursor tells.
  const isFromEvents = start ? start.deliveryId !== "" : await startsFromEvents(db, all, filter)
  const { page, cursor } = isFromEvents
    ? await readFromEvents(db, all, filter, start)
    : await readFromDeliveries(db, all, filter, start)
  return { deliveries: await toDeliveries(db, page, destinations), cursor }
}

export async function listSubjectDeliveries(
  config: Config,
  context: Context,
  { orgId: askedOrgId, allOrgs: askedAllOrgs, ...filter }: Parsed<"listSubjectDeliveries">
): Promise<DeliveryPage> {
  const { orgId, allOrgs } = await readOwner(config, context, { orgId: askedOrgId, allOrgs: askedAllOrgs })
  const destinations = await context.db.findMany<DestinationRow>({
    model: destinationModel,
    where: [is("orgId", orgId), is("allOrgs", allOrgs), is("removedAt", null)]
  })
  return readSubjectLog(context.db, destinations, filter)
}
