// Reading what was sent to a destination, and how each try went.
import { readPage } from "better-apps"
import { notFound, requireDelivery, requireDestination } from "./access.js"
import type { AttemptPage, DeliveryPage } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { toAttempt, toDeliveries } from "./delivery.js"
import { isKept } from "./eraseEvents.js"
import type { Parsed } from "./inputs.js"
import type { WebhookAttempt, WebhookDeliveryWithPayload } from "./records.js"
import { toPayload } from "./request.js"
import { attemptModel, deliveryModel, eventModel, type AttemptRow, type DeliveryRow, type EventRow } from "./schema.js"
import { readSubjectLog } from "./subjectLog.js"
import { is, isBefore, isFrom, isIn } from "./where.js"

export async function listDeliveries(
  config: Config,
  context: Context,
  { destinationId, subjectType, subjectId, ...filter }: Parsed<"listDeliveries">
): Promise<DeliveryPage> {
  const destination = await requireDestination(config, context, destinationId)
  if (subjectType !== undefined && subjectId !== undefined) {
    return readSubjectLog(context.db, [destination], { subjectType, subjectId, ...filter })
  }
  const { status, from, to, direction = "desc", cursor, limit } = filter
  const { items, cursor: next } = await readPage<DeliveryRow>(context.db, {
    model: deliveryModel,
    where: [
      is("destinationId", destinationId),
      ...(status ? [isIn("status", status)] : []),
      ...(from ? [isFrom("createdAt", from)] : []),
      ...(to ? [isBefore("createdAt", to)] : [])
    ],
    sortBy: { field: "createdAt", direction },
    cursor,
    limit
  })
  return { deliveries: await toDeliveries(context.db, items, [destination]), cursor: next }
}

export async function getDelivery(
  config: Config,
  context: Context,
  { deliveryId }: Parsed<"delivery">
): Promise<{ delivery: WebhookDeliveryWithPayload }> {
  const { db } = context
  const { delivery, destination } = await requireDelivery(config, context, deliveryId)
  const [event, [shown]] = await Promise.all([
    db.findOne<EventRow>({ model: eventModel, where: [is("id", delivery.eventId), isKept] }),
    toDeliveries(db, [delivery], [destination])
  ])
  if (!event || !shown) {
    throw notFound("delivery")
  }
  return { delivery: { ...shown, payload: toPayload(event) } }
}

export async function listAttempts(
  config: Config,
  context: Context,
  { deliveryId, direction = "desc", cursor, limit }: Parsed<"listAttempts">
): Promise<AttemptPage> {
  await requireDelivery(config, context, deliveryId)
  const { items, cursor: next } = await readPage<AttemptRow>(context.db, {
    model: attemptModel,
    where: [is("deliveryId", deliveryId)],
    sortBy: { field: "startTime", direction },
    cursor,
    limit
  })
  return { attempts: items.map(toAttempt), cursor: next }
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
