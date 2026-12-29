// A delivery and its attempts as calls give them back, with what's read from the other tables for that.
import type { DatabaseAdapter, SubjectRef } from "better-apps"
import { isKept } from "./eraseEvents.js"
import { groupBy } from "./groupBy.js"
import type { WebhookAttempt, WebhookDelivery } from "./records.js"
import { isAccepted } from "./request.js"
import { isDown } from "./schedule.js"
import {
  attemptModel,
  eventModel,
  eventSubjectModel,
  type AttemptRow,
  type DeliveryRow,
  type DestinationRow,
  type EventRow,
  type EventSubjectRow
} from "./schema.js"
import { isIn, isNot } from "./where.js"

/** What the last try of a delivery is read with. The answer can be long, and a list doesn't show it. */
const lastAttemptFields = ["deliveryId", "startTime", "durationMs", "statusCode", "error"] as const

type Last = Pick<AttemptRow, (typeof lastAttemptFields)[number]>
type EventSummary = Pick<EventRow, "id" | "type" | "timestamp" | "isTest">

/** What a delivery is shown with, besides its own row. */
type About = {
  event: EventSummary
  subjects: readonly SubjectRef[]
  attemptCount: number
  last: Last | null
  destination: DestinationRow
}

const outcome = (attempt: Pick<AttemptRow, "statusCode">): WebhookAttempt["status"] =>
  isAccepted(attempt) ? "delivered" : "failed"

/** A delivery as a call gives it back. Nothing is planned while its destination is off, or is down and being waited for. */
export const toDelivery = (
  { id, destinationId, status, nextAttemptTime, createdAt }: DeliveryRow,
  { event, subjects, attemptCount, last, destination }: About
): WebhookDelivery => ({
  id,
  destinationId,
  event: {
    id: event.id,
    type: event.type,
    timestamp: event.timestamp,
    isTest: event.isTest,
    subjects: subjects.map(({ subjectType, subjectId }) => ({ subjectType, subjectId }))
  },
  status,
  attemptCount,
  nextAttemptTime: destination.status === "enabled" && !isDown(destination) ? nextAttemptTime : null,
  lastAttempt: last && {
    status: outcome(last),
    startTime: last.startTime,
    durationMs: last.durationMs,
    statusCode: last.statusCode,
    error: last.error
  },
  createdAt
})

/** An attempt as a call gives it back. */
export const toAttempt = (row: AttemptRow): WebhookAttempt => ({
  id: row.id,
  deliveryId: row.deliveryId,
  status: outcome(row),
  isManual: row.isManual,
  startTime: row.startTime,
  durationMs: row.durationMs,
  statusCode: row.statusCode,
  error: row.error,
  responseBody: row.responseBody
})

/** The last try of each of these deliveries, for those that have one. */
const readLastAttempts = async (db: DatabaseAdapter, deliveryIds: readonly string[]): Promise<Last[]> =>
  db.findMany<Last>({
    model: attemptModel,
    where: [isIn("deliveryId", deliveryIds)],
    distinct: "deliveryId",
    sortBy: [
      { field: "startTime", direction: "desc" },
      { field: "id", direction: "desc" }
    ],
    select: lastAttemptFields
  })

/** How many attempts each of these deliveries has, by its id. One that isn't saved yet can be left out. */
async function countAttempts(
  db: DatabaseAdapter,
  deliveryIds: readonly string[],
  leftOut?: AttemptRow
): Promise<Map<unknown, number>> {
  const groups = await db.countGroups({
    model: attemptModel,
    where: [isIn("deliveryId", deliveryIds), ...(leftOut ? [isNot("id", leftOut.id)] : [])],
    groupBy: ["deliveryId"]
  })
  return new Map(groups.map(({ group, count }) => [group.deliveryId, count]))
}

/** The records that each of these events is about, by its id. */
async function readSubjects(db: DatabaseAdapter, eventIds: readonly string[]): Promise<Map<string, EventSubjectRow[]>> {
  const rows = await db.findMany<EventSubjectRow>({
    model: eventSubjectModel,
    where: [isIn("eventId", eventIds)],
    sortBy: { field: "id", direction: "asc" }
  })
  return groupBy(rows, ({ eventId }) => eventId)
}

/** Deliveries to some destinations, each with its event and how the last try went. */
export async function toDeliveries(
  db: DatabaseAdapter,
  rows: readonly DeliveryRow[],
  destinations: readonly DestinationRow[]
): Promise<WebhookDelivery[]> {
  if (rows.length === 0) {
    return []
  }
  const ids = rows.map(({ id }) => id)
  const eventIds = [...new Set(rows.map(({ eventId }) => eventId))]
  const [events, subjects, attempts, counts] = await Promise.all([
    db.findMany<EventSummary>({
      model: eventModel,
      where: [isIn("id", eventIds), isKept],
      select: ["id", "type", "timestamp", "isTest"]
    }),
    readSubjects(db, eventIds),
    readLastAttempts(db, ids),
    countAttempts(db, ids)
  ])
  const eventById = new Map(events.map((event) => [event.id, event]))
  const lastByDelivery = new Map(attempts.map((attempt) => [attempt.deliveryId, attempt]))
  const destinationById = new Map(destinations.map((destination) => [destination.id, destination]))
  return rows.flatMap((row) => {
    const destination = destinationById.get(row.destinationId)
    // The event of one that was deleted or erased a moment ago is gone, and then so is the delivery.
    const event = eventById.get(row.eventId)
    if (!event || !destination) {
      return []
    }
    const about = {
      event,
      subjects: subjects.get(event.id) ?? [],
      attemptCount: counts.get(row.id) ?? 0,
      last: lastByDelivery.get(row.id) ?? null,
      destination
    }
    return [toDelivery(row, about)]
  })
}

/** A delivery that ran out of tries, for the app to hear of. Its last attempt doesn't have to be saved yet. */
export async function toFailed(
  db: DatabaseAdapter,
  { delivery, destination, event }: { delivery: DeliveryRow; destination: DestinationRow; event: EventRow },
  last: AttemptRow | null
): Promise<WebhookDelivery> {
  const [subjects, counts] = await Promise.all([
    readSubjects(db, [event.id]),
    countAttempts(db, [delivery.id], last ?? undefined)
  ])
  return toDelivery(
    { ...delivery, status: "failed", nextAttemptTime: null },
    {
      event,
      subjects: subjects.get(event.id) ?? [],
      attemptCount: (counts.get(delivery.id) ?? 0) + (last ? 1 : 0),
      last,
      destination
    }
  )
}
