import type { WriteOperation } from "better-apps"
import { notFound, requireDestination } from "./access.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { checkUrl } from "./createDestination.js"
import { readDestination, toDestination } from "./destinations.js"
import { checkEvents } from "./eventTypes.js"
import type { Parsed } from "./inputs.js"
import { isSameJson } from "./json.js"
import { checkMetadata } from "./metadata.js"
import type { WebhookDestination } from "./records.js"
import { deliveryModel, destinationModel, subscriptionModel, type DestinationRow } from "./schema.js"
import { is, isAfter, isIn } from "./where.js"

type Changes = Partial<Pick<DestinationRow, "url" | "description" | "metadata" | "status">> & { events?: string[] }

/** What's different from what a destination already has. */
async function findChanges(
  config: Config,
  context: Context,
  before: WebhookDestination,
  { url, events, description, metadata, status }: Parsed<"update">
): Promise<Changes> {
  if (url !== undefined) {
    checkUrl(config, url)
  }
  if (events) {
    checkEvents(config, context, events, before.events)
  }
  const kept = metadata === undefined ? before.metadata : await checkMetadata(config.metadata, metadata)
  return {
    ...(url !== undefined && url !== before.url && { url }),
    ...(events && !isSameJson(events, before.events) && { events }),
    ...(description !== undefined && description !== before.description && { description }),
    ...(!isSameJson(kept, before.metadata) && { metadata: kept }),
    ...(status !== undefined && status !== before.status && { status })
  }
}

/** Replaces what a destination chose, without touching what stays. */
function toSubscriptionWrites(id: string, before: readonly string[], events: readonly string[]): WriteOperation[] {
  const gone = before.filter((name) => !events.includes(name))
  const added = events.filter((name) => !before.includes(name))
  return [
    ...(gone.length > 0
      ? [
          {
            type: "deleteMany",
            model: subscriptionModel,
            where: [is("destinationId", id), isIn("eventType", gone)]
          } as const
        ]
      : []),
    ...(added.length > 0
      ? [
          {
            type: "createMany",
            model: subscriptionModel,
            data: added.map((eventType) => ({ id: crypto.randomUUID(), destinationId: id, eventType }))
          } as const
        ]
      : [])
  ]
}

/** What a new status or address means for what waits. */
function toSchedule(row: DestinationRow, { url, status }: Changes): { startsAfresh: boolean; fields: object } {
  const now = new Date()
  const isOn = (status ?? row.status) === "enabled"
  if (isOn && (status !== undefined || url !== undefined)) {
    return { startsAfresh: true, fields: { failingSince: null, warnedAt: null, nextSendTime: now } }
  }
  switch (status) {
    case "disabled":
      // The next run gives up on what waits.
      return { startsAfresh: false, fields: { nextSendTime: now } }
    case "paused":
      return { startsAfresh: false, fields: { nextSendTime: null } }
    default:
      return { startsAfresh: false, fields: {} }
  }
}

export async function updateDestination(
  config: Config,
  context: Context,
  input: Parsed<"update">
): Promise<{ destination: WebhookDestination }> {
  const { db, emit, now } = context
  const row = await requireDestination(config, context, input.destinationId)
  const before = await readDestination(db, row)
  const changes = await findChanges(config, context, before, input)
  const changed = Object.keys(changes)
  if (changed.length === 0) {
    return { destination: before }
  }
  const { events = before.events, ...fields } = changes
  const schedule = toSchedule(row, changes)
  const update = {
    ...fields,
    // A person did this, so it's no longer something that webhooks did.
    ...(changes.status !== undefined && { statusReason: null }),
    ...schedule.fields,
    updatedAt: now
  }
  const destination = toDestination({ ...row, ...update }, events)
  emit("destination.updated", { destination, changed })
  const [updated] = await db.batch([
    { type: "updateMany", model: destinationModel, where: [is("id", row.id), is("removedAt", null)], update },
    ...toSubscriptionWrites(row.id, before.events, events),
    ...(schedule.startsAfresh
      ? [
          {
            type: "updateMany",
            model: deliveryModel,
            where: [is("destinationId", row.id), is("status", "pending"), isAfter("attemptCount", 0)],
            update: { attemptCount: 0, nextAttemptTime: new Date() }
          } as const
        ]
      : [])
  ])
  if (updated === 0) {
    // Somebody removed it at the same moment.
    throw notFound()
  }
  return { destination }
}
