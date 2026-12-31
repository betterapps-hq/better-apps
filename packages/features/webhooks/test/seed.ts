import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import {
  destinationModel,
  subscriptionModel,
  eventModel,
  eventSubjectModel,
  deliveryModel,
  attemptModel,
  connectionModel,
  receivedEventModel,
  type DestinationRow,
  type SubscriptionRow,
  type EventRow,
  type EventSubjectRow,
  type DeliveryRow,
  type AttemptRow,
  type ConnectionRow,
  type ReceivedRow
} from "../src/schema.js"

/** Historical deliveries only. No network calls, jobs or credentials are needed. */
export function seedWebhooks(
  random: SeedContext,
  orgId: string,
  createdBy: string,
  subjects: readonly { id: string; authorId: string; createdAt: Date; threadId: string }[]
) {
  const destinationId = random.id(),
    connectionId = random.id(),
    type = "comments.comment.created"
  const createdAt = new Date(Date.UTC(2024, 11, 1))
  const owner = { orgId, createdBy, createdAt, updatedAt: createdAt, removedAt: null, description: null }
  const destinations: DestinationRow[] = [
    {
      ...owner,
      id: destinationId,
      url: "https://receiver.example.test/hooks/" + orgId,
      queue: null,
      encryptedCredentials: null,
      allOrgs: false,
      metadata: null,
      status: "paused",
      statusReason: null,
      failingSince: null,
      warnedAt: null,
      nextSendTime: null
    }
  ]
  const subscriptions: SubscriptionRow[] = [{ id: random.id(), destinationId, eventType: type }]
  const events: EventRow[] = [],
    references: EventSubjectRow[] = [],
    deliveries: DeliveryRow[] = [],
    attempts: AttemptRow[] = [],
    received: ReceivedRow[] = []
  let lastReceivedAt: Date | null = null
  for (const { id: subjectId, authorId, threadId, createdAt } of subjects) {
    const eventId = random.id(),
      deliveryId = random.id(),
      startTime = new Date(createdAt.getTime() + 1000)
    events.push({
      id: eventId,
      type,
      orgId,
      author: { type: "user", userId: authorId },
      data: { commentId: subjectId, threadId },
      isTest: false,
      timestamp: createdAt,
      createdAt
    })
    references.push({ id: random.id(), eventId, subjectType: "comments.comment", subjectId, createdAt })
    deliveries.push({
      id: deliveryId,
      eventId,
      destinationId,
      status: "delivered",
      attemptCount: 1,
      nextAttemptTime: null,
      createdAt
    })
    attempts.push({
      id: random.id(),
      deliveryId,
      isManual: false,
      startTime,
      durationMs: 1 + random.popularity(500),
      statusCode: 204,
      error: null,
      responseBody: null
    })
    if (random.chance(0.15)) {
      if (!lastReceivedAt || startTime > lastReceivedAt) {
        lastReceivedAt = startTime
      }
      received.push({
        id: random.id(),
        source: "feedback",
        orgId,
        connectionId,
        externalId: eventId,
        type: "feedback.received",
        payload: { threadId },
        headers: {},
        status: "handled",
        attemptCount: 1,
        nextAttemptTime: null,
        error: null,
        createdAt: startTime,
        handledAt: random.later(startTime)
      })
    }
  }
  const connections: ConnectionRow[] = [
    {
      ...owner,
      id: connectionId,
      source: "feedback",
      lastReceivedAt,
      lastRefusedAt: null,
      lastRefusal: null,
      limitedUntil: null
    }
  ]
  return {
    [destinationModel]: destinations,
    [subscriptionModel]: subscriptions,
    [connectionModel]: connections,
    [eventModel]: events,
    [eventSubjectModel]: references,
    [deliveryModel]: deliveries,
    [attemptModel]: attempts,
    [receivedEventModel]: received
  }
}
