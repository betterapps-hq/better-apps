import type { DatabaseAdapter, WriteOperation } from "better-apps"
import { groupBy } from "./groupBy.js"
import type { WebhookDestination } from "./records.js"
import { subscriptionModel, type DestinationRow, type SubscriptionRow } from "./schema.js"
import { isIn } from "./where.js"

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
