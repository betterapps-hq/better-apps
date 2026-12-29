import type { DatabaseAdapter, WriteOperation } from "better-apps"
import { groupBy } from "./groupBy.js"
import type { WebhookDestination, WebhookDestinationWithCounts } from "./records.js"
import { deliveryModel, subscriptionModel, type DestinationRow, type SubscriptionRow } from "./schema.js"
import { latestOf } from "./times.js"
import { hasTime, is, isIn } from "./where.js"

/**
 * A destination as callers and the app see it. Each field is named here, so one that's added to the table later stays
 * inside until it's added here too.
 */
export const toDestination = (row: DestinationRow, events: readonly string[]): WebhookDestination => ({
  id: row.id,
  orgId: row.orgId,
  allOrgs: row.allOrgs,
  ...(row.queue ? { url: null, queue: row.queue } : { url: row.url, queue: null }),
  description: row.description,
  metadata: row.metadata,
  events: [...events].sort(),
  status: row.status,
  statusReason: row.statusReason,
  failingSince: row.failingSince,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt
})

/** Saves what a destination chose. */
export const toSubscriptionWrite = (destinationId: string, events: readonly string[]): WriteOperation => ({
  type: "createMany",
  model: subscriptionModel,
  data: events.map((eventType) => ({ id: crypto.randomUUID(), destinationId, eventType }))
})

/** Destinations with what each of them chose. */
export async function toDestinations(
  db: DatabaseAdapter,
  rows: readonly DestinationRow[]
): Promise<WebhookDestination[]> {
  if (rows.length === 0) {
    return []
  }
  const subscriptions = await db.findMany<Pick<SubscriptionRow, "destinationId" | "eventType">>({
    model: subscriptionModel,
    where: [
      isIn(
        "destinationId",
        rows.map(({ id }) => id)
      )
    ],
    select: ["destinationId", "eventType"]
  })
  const chosen = groupBy(subscriptions, ({ destinationId }) => destinationId)
  return rows.map((row) =>
    toDestination(
      row,
      (chosen.get(row.id) ?? []).map(({ eventType }) => eventType)
    )
  )
}

export async function readDestination(db: DatabaseAdapter, row: DestinationRow): Promise<WebhookDestination> {
  const [destination] = await toDestinations(db, [row])
  return destination!
}

/** What a destination still has to get: how many, and when the first of them is due. */
type Waiting = { count: number; dueTime: Date | null }
type Counts = { waiting: Waiting; failedCount: number }

export const noCounts: Counts = { waiting: { count: 0, dueTime: null }, failedCount: 0 }

/**
 * A destination as a call answers it. What's due can have to wait for the destination's own time, such as while it's down.
 */
export const withCounts = (
  destination: WebhookDestination,
  { nextSendTime }: Pick<DestinationRow, "nextSendTime">,
  { waiting: { count, dueTime }, failedCount }: Counts
): WebhookDestinationWithCounts => ({
  ...destination,
  pendingCount: count,
  failedCount,
  nextAttemptTime: destination.status === "enabled" && dueTime ? latestOf(dueTime, nextSendTime ?? dueTime) : null
})

/** What waits for each of these destinations and what failed, in the same order. Tests don't count. */
export async function readCounts(db: DatabaseAdapter, destinationIds: readonly string[]): Promise<Counts[]> {
  if (destinationIds.length === 0) {
    return []
  }
  const isTheirs = isIn("destinationId", destinationIds)
  const [waiting, failed] = await Promise.all([
    db.countGroups({
      model: deliveryModel,
      // Only what waits has a time, so the index has all of the answer. A test never waits.
      where: [isTheirs, hasTime("nextAttemptTime")],
      groupBy: ["destinationId"],
      min: ["nextAttemptTime"]
    }),
    db.countGroups({
      model: deliveryModel,
      where: [isTheirs, is("status", "failed"), { field: "eventId", isMany: true, matches: [is("isTest", false)] }],
      groupBy: ["destinationId"]
    })
  ])
  const waitingById = new Map(
    waiting.map(({ group, count, min }) => [group.destinationId, { count, dueTime: min?.nextAttemptTime as Date }])
  )
  const failedById = new Map(failed.map(({ group, count }) => [group.destinationId, count]))
  return destinationIds.map((id) => ({
    waiting: waitingById.get(id) ?? noCounts.waiting,
    failedCount: failedById.get(id) ?? 0
  }))
}

/** Destinations as calls answer them. */
export async function toDestinationsWithCounts(
  db: DatabaseAdapter,
  rows: readonly DestinationRow[]
): Promise<WebhookDestinationWithCounts[]> {
  const ids = rows.map(({ id }) => id)
  const [destinations, counts] = await Promise.all([toDestinations(db, rows), readCounts(db, ids)])
  return destinations.map((destination, index) => withCounts(destination, rows[index]!, counts[index]!))
}
