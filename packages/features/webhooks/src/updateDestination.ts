import { notFound, requireDestination } from "./access.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { checkUrl } from "./createDestination.js"
import { readCounts, readDestination, toDestination, toSubscriptionWrite, withCounts } from "./destinations.js"
import { refuseInput } from "./errors.js"
import { checkEvents } from "./eventTypes.js"
import type { Parsed } from "./inputs.js"
import { isSameJson } from "./json.js"
import { checkMetadata } from "./metadata.js"
import { paceOf, readQueue } from "./queue.js"
import type { WebhookDestination, WebhookDestinationWithCounts } from "./records.js"
import { deliveryModel, destinationModel, subscriptionModel, type DestinationRow, type PlaceRow } from "./schema.js"
import { after } from "./times.js"
import { takePlannedTurn } from "./turn.js"
import { is, isAfter } from "./where.js"

type Changes = Partial<Pick<DestinationRow, "description" | "metadata" | "status">> & {
  /** Another address, or the queue with what was filled in now. */
  place?: { url: string } | Extract<PlaceRow, { url: null }>
  events?: string[]
}

/** Where a destination's events go from now on, or `undefined` when that stays the same. */
async function findPlace(
  config: Config,
  { db }: Context,
  before: WebhookDestination,
  { url, queue }: Parsed<"update">
): Promise<Changes["place"]> {
  if (url !== undefined) {
    if (before.queue) {
      return refuseInput("This destination is a queue, so it has no address. Add a new one for an address.", ["url"])
    }
    await checkUrl(config, db, url)
  }
  if (!queue) {
    return url === undefined || url === before.url ? undefined : { url }
  }
  if (!before.queue) {
    return refuseInput("This destination is an address, so it has no queue. Add a new one for a queue.", ["queue"])
  }
  // What was shown can be sent back, without a token. A token that's filled in counts as new, also when it's the same.
  return isSameJson(queue, before.queue) ? undefined : readQueue(config, before, queue)
}

/** What's different from what a destination already has. */
async function findChanges(
  config: Config,
  context: Context,
  before: WebhookDestination,
  input: Parsed<"update">
): Promise<Changes> {
  const { events, description, metadata, status } = input
  const place = await findPlace(config, context, before, input)
  if (events) {
    checkEvents(config, context, events, before.events)
  }
  const kept = metadata === undefined ? before.metadata : await checkMetadata(config.metadata, metadata)
  return {
    ...(place && { place }),
    ...(events && !isSameJson(events, before.events) && { events }),
    ...(description !== undefined && description !== before.description && { description }),
    ...(!isSameJson(kept, before.metadata) && { metadata: kept }),
    ...(status !== undefined && status !== before.status && { status })
  }
}

/** What a new status, address or queue means for what waits. It's sent from `startsAt` on, when it starts afresh. */
function toSchedule(
  config: Config,
  row: DestinationRow,
  { place, status }: Changes
): { startsAt: Date | null; fields: Partial<DestinationRow> } {
  const now = new Date()
  const isOn = (status ?? row.status) === "enabled"
  if (isOn && (status !== undefined || place)) {
    const nextSendTime = after(now, paceOf(config, row))
    return { startsAt: nextSendTime, fields: { failingSince: null, warnedAt: null, nextSendTime } }
  }
  switch (status) {
    case "disabled":
      // The next run gives up on what waits.
      return { startsAt: null, fields: { nextSendTime: now } }
    case "paused":
      return { startsAt: null, fields: { nextSendTime: null } }
    default:
      return { startsAt: null, fields: {} }
  }
}

export async function updateDestination(
  config: Config,
  context: Context,
  input: Parsed<"update">
): Promise<{ destination: WebhookDestinationWithCounts }> {
  const { db, emit, now, measure, waitUntil, reportError } = context
  const row = await requireDestination(config, context, input.destinationId)
  const before = await readDestination(db, row)
  const changes = await findChanges(config, context, before, input)
  const placeName = row.queue ? "queue" : "url"
  const changed = Object.keys(changes).map((name) => (name === "place" ? placeName : name))
  const answer = async (destination: WebhookDestination, current: DestinationRow) => {
    const [counts] = await readCounts(db, [row.id])
    return { destination: withCounts(destination, current, counts!) }
  }
  if (changed.length === 0) {
    return answer(before, row)
  }
  const { events = before.events, place, ...fields } = changes
  const schedule = toSchedule(config, row, changes)
  const update = {
    ...fields,
    ...place,
    // A person did this, so it's no longer something that webhooks did.
    ...(changes.status !== undefined && { statusReason: null }),
    ...schedule.fields,
    updatedAt: now
  }
  const updated = { ...row, ...update } as DestinationRow
  const destination = toDestination(updated, events)
  emit("destination.updated", { destination, changed })
  const isUpdated = await db.batchWith({
    queries: [],
    operations: [
      { type: "updateMany", model: destinationModel, where: [is("id", row.id), is("removedAt", null)], update },
      // All of them are replaced, so of two people who change them at once, the last one's stay.
      ...(changes.events
        ? [
            { type: "deleteMany", model: subscriptionModel, where: [is("destinationId", row.id)] } as const,
            toSubscriptionWrite(row.id, events)
          ]
        : []),
      ...(schedule.startsAt
        ? [
            {
              type: "updateMany",
              model: deliveryModel,
              where: [
                is("destinationId", row.id),
                is("status", "pending"),
                // One that waits because its queue got too many calls has no tries behind it.
                { anyOf: [[isAfter("attemptCount", 0)], [isAfter("nextAttemptTime", new Date())]] }
              ],
              update: { attemptCount: 0, nextAttemptTime: new Date() }
            } as const
          ]
        : [])
    ]
  })
  if (!isUpdated) {
    // Somebody removed it at the same moment.
    throw notFound()
  }
  const answered = await answer(destination, updated)
  if (waitUntil && schedule.startsAt && answered.destination.pendingCount > 0) {
    // What waits doesn't have to wait for the next run. When this process can't get to it, that run does it.
    waitUntil(takePlannedTurn(config, { db, emit, measure, reportError, waitUntil }, updated, schedule.startsAt))
  }
  return answered
}
