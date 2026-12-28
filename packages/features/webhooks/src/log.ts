// Reading what was sent to a destination, and how each try went.
import type { DatabaseAdapter } from "better-apps"
import { notFound, requireDelivery, requireDestination } from "./access.js"
import type { AttemptPage, DeliveryPage } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { toPage, toPageQuery } from "./cursor.js"
import { lastAttemptFields, toAttempt, toDelivery } from "./delivery.js"
import type { Parsed } from "./inputs.js"
import { pageSize } from "./limits.js"
import type { WebhookAttempt, WebhookDelivery, WebhookDeliveryWithPayload } from "./records.js"
import { toPayload } from "./request.js"
import {
  attemptModel,
  deliveryModel,
  eventModel,
  type AttemptRow,
  type DeliveryRow,
  type DestinationRow,
  type EventRow
} from "./schema.js"
import { is, isBefore, isFrom, isIn } from "./where.js"

type EventSummary = Pick<EventRow, "id" | "type" | "timestamp">
type LastRow = Pick<AttemptRow, (typeof lastAttemptFields)[number]>

/** The last try of each of these deliveries, for those that have one. */
const readLastAttempts = async (db: DatabaseAdapter, deliveryIds: readonly string[]): Promise<LastRow[]> =>
  db.findMany<LastRow>({
    model: attemptModel,
    where: [isIn("deliveryId", deliveryIds)],
    distinct: "deliveryId",
    sortBy: [
      { field: "startTime", direction: "desc" },
      { field: "id", direction: "desc" }
    ],
    select: lastAttemptFields
  })

/** Deliveries to one destination, each with its event and how the last try went. */
export async function toDeliveries(
  db: DatabaseAdapter,
  rows: readonly DeliveryRow[],
  destination: DestinationRow
): Promise<WebhookDelivery[]> {
  if (rows.length === 0) {
    return []
  }
  const ids = rows.map(({ id }) => id)
  const [events, attempts] = await Promise.all([
    db.findMany<EventSummary>({
      model: eventModel,
      where: [isIn("id", [...new Set(rows.map(({ eventId }) => eventId))])],
      select: ["id", "type", "timestamp"]
    }),
    readLastAttempts(db, ids)
  ])
  const eventById = new Map(events.map((event) => [event.id, event]))
  const lastByDelivery = new Map(attempts.map((attempt) => [attempt.deliveryId, attempt]))
  return rows.flatMap((row) => {
    // The event of one that was deleted a moment ago is gone, and then so is the delivery.
    const event = eventById.get(row.eventId)
    return event ? [toDelivery(row, { event, last: lastByDelivery.get(row.id) ?? null, destination })] : []
  })
}

export async function listDeliveries(
  config: Config,
  context: Context,
  { destinationId, status, from, to, direction = "desc", cursor, limit = pageSize }: Parsed<"listDeliveries">
): Promise<DeliveryPage> {
  const destination = await requireDestination(config, context, destinationId)
  const rows = await context.db.findMany<DeliveryRow>({
    model: deliveryModel,
    where: [
      is("destinationId", destinationId),
      ...(status ? [isIn("status", status)] : []),
      ...(from ? [isFrom("createdAt", from)] : []),
      ...(to ? [isBefore("createdAt", to)] : [])
    ],
    ...toPageQuery("createdAt", { direction, cursor, limit })
  })
  const { page, cursor: next } = toPage("createdAt", rows, limit)
  return { deliveries: await toDeliveries(context.db, page, destination), cursor: next }
}

export async function getDelivery(
  config: Config,
  context: Context,
  { deliveryId }: Parsed<"delivery">
): Promise<{ delivery: WebhookDeliveryWithPayload }> {
  const { db } = context
  const { delivery, destination } = await requireDelivery(config, context, deliveryId)
  const [event, [last = null]] = await Promise.all([
    db.findOne<EventRow>({ model: eventModel, where: [is("id", delivery.eventId)] }),
    readLastAttempts(db, [deliveryId])
  ])
  if (!event) {
    throw notFound("delivery")
  }
  return { delivery: { ...toDelivery(delivery, { event, last, destination }), payload: toPayload(event) } }
}

export async function listAttempts(
  config: Config,
  context: Context,
  { deliveryId, direction = "desc", cursor, limit = pageSize }: Parsed<"listAttempts">
): Promise<AttemptPage> {
  await requireDelivery(config, context, deliveryId)
  const rows = await context.db.findMany<AttemptRow>({
    model: attemptModel,
    where: [is("deliveryId", deliveryId)],
    ...toPageQuery("startTime", { direction, cursor, limit })
  })
  const { page, cursor: next } = toPage("startTime", rows, limit)
  return { attempts: page.map(toAttempt), cursor: next }
}

export async function getAttempt(
  config: Config,
  context: Context,
  { deliveryId, attemptId }: Parsed<"attempt">
): Promise<{ attempt: WebhookAttempt }> {
  await requireDelivery(config, context, deliveryId)
  const row = await context.db.findOne<AttemptRow>({
    model: attemptModel,
    where: [is("id", attemptId), is("deliveryId", deliveryId)]
  })
  if (!row) {
    throw notFound("attempt")
  }
  return { attempt: toAttempt(row) }
}
