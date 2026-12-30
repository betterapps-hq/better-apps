// Sends one delivery because somebody asked, and waits for the answer: a test, and sending something again. When it's
// refused, only the log shows it, since it says nothing about the tries that webhooks makes.
import { notFound, requireDelivery, requireDestination } from "./access.js"
import { makeAttempt, toBack, toDelivered } from "./attempt.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { toAttempt, toDeliveries, toDelivery } from "./delivery.js"
import { isKept } from "./eraseEvents.js"
import { WebhooksError } from "./errors.js"
import { makeExample } from "./eventTypes.js"
import type { Parsed } from "./inputs.js"
import type { WebhookAttempt, WebhookDelivery } from "./records.js"
import { isAccepted } from "./request.js"
import {
  attemptModel,
  deliveryModel,
  eventModel,
  type AttemptRow,
  type DeliveryRow,
  type DestinationRow,
  type EventRow,
  type SecretRow
} from "./schema.js"
import { readSecrets } from "./storedSecrets.js"
import { is } from "./where.js"

/** What a test sends when nobody chose an event. Its data is empty, which is enough to see whether an address works. */
const testType = "webhook.test"

type Sent = { delivery: WebhookDelivery; attempt: WebhookAttempt }

/** Why nothing can be sent, and what helps. */
function toProblem(made: "UNREADABLE" | "NOT_OFFERED", { queue }: DestinationRow): string {
  if (made === "NOT_OFFERED") {
    return "This app no longer sends to this kind of queue. Add a destination of another kind."
  }
  return queue
    ? "This destination's token can't be read, so nothing can be sent. Enter it again."
    : "This destination's secret can't be read, so nothing can be sent. Make a new secret, and don't keep the old one."
}

/** Makes the request, or says why it can't be made. */
async function request(
  config: Config,
  context: Context,
  about: { delivery: Pick<DeliveryRow, "id">; destination: DestinationRow; event: EventRow; secrets: SecretRow[] }
): Promise<AttemptRow> {
  const made = await makeAttempt(config, context, about, { isManual: true })
  if (made === "NOT_SENT") {
    throw new Error("This platform allows no more requests in one call, so webhooks couldn't send anything.")
  }
  if (typeof made === "string") {
    // A destination that was just removed has no secrets either.
    await requireDestination(config, context, about.destination.id)
    throw new WebhooksError("CONFLICT", toProblem(made, about.destination))
  }
  return made.attempt
}

export async function sendTest(
  config: Config,
  context: Context,
  { destinationId, type = testType }: Parsed<"sendTest">
): Promise<Sent> {
  const { db, actor, author, now } = context
  const destination = await requireDestination(config, context, destinationId)
  const id = crypto.randomUUID()
  const orgId = destination.allOrgs ? (actor?.orgId ?? null) : destination.orgId
  const data = type === testType ? {} : await makeExample(config, context, { type, id, orgId })
  const event: EventRow = { id, type, orgId, author, data, isTest: true, timestamp: now, createdAt: now }
  const planned = { id: crypto.randomUUID(), eventId: id, destinationId, attemptCount: 0, createdAt: now }

  const secrets = await readSecrets(db, "destinationId", [destinationId])
  const attempt = await request(config, context, { delivery: planned, destination, event, secrets })
  const isBack = isAccepted(attempt)
  const delivery: DeliveryRow = { ...planned, status: isBack ? "delivered" : "failed", nextAttemptTime: null }
  try {
    // It's saved once it's over, so a server that stops halfway leaves no test that seems to wait forever.
    await db.batch([
      { type: "create", model: eventModel, data: event },
      { type: "create", model: deliveryModel, data: delivery },
      { type: "create", model: attemptModel, data: attempt },
      ...(isBack ? toBack(config, destination) : [])
    ])
  } catch (error) {
    await requireDestination(config, context, destinationId)
    throw error
  }
  // Somebody can have removed the destination while its receiver answered. Then this goes with the rest of its log.
  await requireDestination(config, context, destinationId)
  return {
    delivery: toDelivery(delivery, { event, subjects: [], attemptCount: 1, last: attempt, destination }),
    attempt: toAttempt(attempt)
  }
}

export async function resend(config: Config, context: Context, { deliveryId }: Parsed<"delivery">): Promise<Sent> {
  const { db } = context
  const { delivery, destination } = await requireDelivery(config, context, deliveryId)
  // Read last, so nothing comes between this and the request.
  const [event, secrets] = await Promise.all([
    db.findOne<EventRow>({ model: eventModel, where: [is("id", delivery.eventId), isKept] }),
    readSecrets(db, "destinationId", [destination.id])
  ])
  if (!event) {
    throw notFound("delivery")
  }
  const attempt = await request(config, context, { delivery, destination, event, secrets })
  try {
    await db.batch([
      { type: "create", model: attemptModel, data: attempt },
      ...(isAccepted(attempt) ? [toDelivered([delivery]), ...toBack(config, destination)] : [])
    ])
  } catch (error) {
    await requireDelivery(config, context, deliveryId)
    throw error
  }
  // A run can have tried it too meanwhile, so it's read again.
  const current = await requireDelivery(config, context, deliveryId)
  const [saved] = await toDeliveries(db, [current.delivery], [current.destination])
  if (!saved) {
    throw notFound("delivery")
  }
  return { delivery: saved, attempt: toAttempt(attempt) }
}
