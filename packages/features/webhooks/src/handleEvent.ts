// Saves an event once, with a delivery for each destination that chose it, and starts the first tries. An address gets
// its own right away. A queue gets one call for all events of the same second.
import type { DatabaseAdapter, EventContext, OrgEvent, Where } from "better-apps"
import { giveBack, tryDelivery } from "./attempt.js"
import type { Config } from "./config.js"
import type { HandlingTools } from "./context.js"
import { toDestinations } from "./destinations.js"
import type { WebhooksEvents } from "./events.js"
import { groupBy } from "./groupBy.js"
import { toJson } from "./json.js"
import type { OutgoingEvent } from "./options.js"
import { paceOf, type QueueRow } from "./queue.js"
import { isDown, planCall, spacingMs, wake } from "./schedule.js"
import {
  deliveryModel,
  destinationModel,
  eventModel,
  eventSubjectModel,
  subscriptionModel,
  type DeliveryRow,
  type DestinationRow,
  type EventRow,
  type EventSubjectRow
} from "./schema.js"
import { readSecrets } from "./storedSecrets.js"
import { after } from "./times.js"
import { takePlannedTurn } from "./turn.js"
import { is, isIn } from "./where.js"

/** Destinations that get events, or keep them until they're turned on again. */
export const isListening = isIn("status", ["enabled", "paused"])

/** Destinations that chose one of these types, or all of them. */
export const choseOneOf = (types: readonly string[]): Where => ({
  from: subscriptionModel,
  field: "destinationId",
  // Every organization can have chosen the same type, so the organization's destinations are found first.
  isMany: true,
  matches: [isIn("eventType", [...types, "*"])]
})

/** The destinations that hear from an organization: its own, and those for all of them. */
const ofOrganization = (orgId: string | null): Where[][] => [
  [is("orgId", orgId), is("allOrgs", false)],
  [is("orgId", null), is("allOrgs", true)]
]

/** The destinations that the app's own rule lets have an event. */
async function findReceivers(
  { canReceive }: Config,
  db: DatabaseAdapter,
  event: OutgoingEvent
): Promise<DestinationRow[]> {
  const rows = await db.findMany<DestinationRow>({
    model: destinationModel,
    where: [isListening, choseOneOf([event.type])],
    matchAny: ofOrganization(event.orgId)
  })
  if (!canReceive) {
    return rows
  }
  const destinations = await toDestinations(db, rows)
  const answers = await Promise.all(destinations.map(async (destination) => canReceive({ destination, event })))
  return rows.filter((_, index) => answers[index] === true)
}

/** A row for each record that an event names. One that it names twice counts once. */
function toSubjectRows({ id: eventId, subjects }: OrgEvent, createdAt: Date): EventSubjectRow[] {
  const named = new Map(
    subjects.map(({ subjectType, subjectId }) => [JSON.stringify([subjectType, subjectId]), { subjectType, subjectId }])
  )
  // Their order is in the last four characters, since MySQL has room for 36.
  const shared = crypto.randomUUID().slice(0, -4)
  return [...named.values()].map((subject, index) => ({
    id: `${shared}${String(index).padStart(4, "0")}`,
    eventId,
    ...subject,
    createdAt
  }))
}

const isSaved = async (db: DatabaseAdapter, id: string): Promise<boolean> =>
  (await db.findOne({ model: eventModel, where: [is("id", id)], select: ["id"] })) !== null

/**
 * Core handed over an event that's saved already, since something went wrong after that. It isn't sent again. It counts
 * as new for as long as core repeats it, so it's still known the next time.
 */
async function repeat(config: Config, db: DatabaseAdapter, eventId: string): Promise<void> {
  const now = new Date()
  const waiting = await db.findMany<Pick<DeliveryRow, "destinationId">>({
    model: deliveryModel,
    where: [is("eventId", eventId), is("status", "pending")],
    select: ["destinationId"]
  })
  await db.updateMany({ model: eventModel, where: [is("id", eventId)], update: { createdAt: now } })
  if (waiting.length > 0) {
    const ids = waiting.map(({ destinationId }) => destinationId)
    // The process that saved it may have stopped before a run could know of it.
    await plan(config, db, await db.findMany<DestinationRow>({ model: destinationModel, where: [isIn("id", ids)] }))
  }
}

/** Has a run look at each address in time, for what isn't tried now and in case this process stops. */
async function wakeAll(
  { holdMs }: Config,
  db: DatabaseAdapter,
  destinations: readonly DestinationRow[],
  isFirst: (destination: DestinationRow) => boolean
): Promise<void> {
  if (destinations.length === 0) {
    return
  }
  const now = new Date()
  const waitOf = (destination: DestinationRow) => {
    if (isFirst(destination)) {
      return holdMs
    }
    return isDown(destination) ? spacingMs(destination) : 0
  }
  await db.batch(
    [...groupBy(destinations, waitOf)].map(([wait, group]) =>
      wake(
        group.map(({ id }) => id),
        after(now, wait)
      )
    )
  )
}

/** A queue whose next call is for this process to make, and when. */
type Planned = { destination: QueueRow; time: Date }

/**
 * Plans a call to each queue, unless one is coming already, so all the events of the same second go in one. Returns those
 * that this process has to make. A run makes the others, and any that this process doesn't get to.
 */
async function planCalls(
  config: Config,
  db: DatabaseAdapter,
  destinations: readonly QueueRow[],
  canWait: boolean
): Promise<Planned[]> {
  if (destinations.length === 0) {
    return []
  }
  const now = new Date()
  // Somebody can have made a call just now, so the next one is always that much later.
  const waitOf = (destination: QueueRow) => (isDown(destination) ? spacingMs(destination) : paceOf(config, destination))
  const planned = destinations.map((destination) => ({ destination, time: after(now, waitOf(destination)) }))
  const results = await db.batch(planned.map(({ destination, time }) => planCall(destination.id, time)))
  return planned.filter(({ destination }, index) => canWait && results[index] === 1 && !isDown(destination))
}

/**
 * Sees to it that each destination gets what was just saved for it. Those that `isFirst` holds for get it right away, so
 * a run only looks at them in case that fails. Returns the calls to queues that this process has to make, if it can wait.
 */
async function plan(
  config: Config,
  db: DatabaseAdapter,
  destinations: readonly DestinationRow[],
  { isFirst = () => false, canWait = false }: { isFirst?: (row: DestinationRow) => boolean; canWait?: boolean } = {}
): Promise<Planned[]> {
  const addresses = destinations.filter(({ queue }) => !queue)
  await wakeAll(config, db, addresses, isFirst)
  const queues = destinations.filter((destination): destination is QueueRow => destination.queue !== null)
  return planCalls(config, db, queues, canWait)
}

/** The destinations as they are now, by id, without those that were turned off meanwhile. */
async function readEnabled(db: DatabaseAdapter, ids: readonly string[]): Promise<Map<string, DestinationRow>> {
  const rows = await db.findMany<DestinationRow>({
    model: destinationModel,
    where: [isIn("id", ids), is("status", "enabled")]
  })
  return new Map(rows.map((row) => [row.id, row]))
}

/** The ids of those deliveries that are still there. They go when their event is erased. */
async function findKept(db: DatabaseAdapter, deliveries: readonly Pick<DeliveryRow, "id">[]): Promise<Set<string>> {
  const rows = await db.findMany<Pick<DeliveryRow, "id">>({
    model: deliveryModel,
    where: [
      isIn(
        "id",
        deliveries.map(({ id }) => id)
      )
    ],
    select: ["id"]
  })
  return new Set(rows.map(({ id }) => id))
}

/** Handles one event. It also gets those that nobody chose, when another feature wanted them. */
export async function handleEvent(
  config: Config,
  { isRestricted, ...event }: OrgEvent & { isRestricted: boolean },
  { db, emit, measure, waitUntil }: Pick<EventContext<WebhooksEvents>, "db" | "emit" | "measure" | "waitUntil">
): Promise<void> {
  const { firstTries } = config
  if (isRestricted || event.silent || !config.isOffered(event)) {
    return
  }
  if (await isSaved(db, event.id)) {
    return repeat(config, db, event.id)
  }
  const receivers = await findReceivers(config, db, event)
  if (receivers.length === 0) {
    return
  }
  const data = config.transform ? toJson(await config.transform({ event })) : event.data
  const now = new Date()
  const row: EventRow = {
    id: event.id,
    type: event.type,
    orgId: event.orgId,
    author: event.author,
    data: data ?? null,
    isTest: false,
    timestamp: event.createdAt,
    createdAt: now
  }
  const made = receivers.map((destination) => {
    const delivery: DeliveryRow = {
      id: crypto.randomUUID(),
      eventId: event.id,
      destinationId: destination.id,
      status: "pending",
      attemptCount: 0,
      nextAttemptTime: now,
      createdAt: now
    }
    return { delivery, destination }
  })
  const subjects = toSubjectRows(event, now)
  const isReady = (destination: DestinationRow) =>
    destination.status === "enabled" && !destination.queue && !isDown(destination)
  const first = waitUntil
    ? firstTries.take(made.filter(({ destination }) => isReady(destination)).map(({ delivery }) => delivery))
    : []
  const firstIds = new Set(first.map(({ destinationId }) => destinationId))
  // Their tries start right away, so they're saved as taken.
  const taken = { attemptCount: 1, nextAttemptTime: after(now, config.holdMs) }
  const deliveries = made.map(({ delivery }) =>
    firstIds.has(delivery.destinationId) ? { ...delivery, ...taken } : delivery
  )
  const leaveAll = () => first.forEach(({ id }) => firstTries.leave(id))

  try {
    await db.batch([
      { type: "create", model: eventModel, data: row },
      ...(subjects.length > 0 ? [{ type: "createMany", model: eventSubjectModel, data: subjects } as const] : []),
      { type: "createMany", model: deliveryModel, data: deliveries }
    ])
  } catch (error) {
    leaveAll()
    // Another process that handles the same event saved it first.
    if (await isSaved(db, event.id)) {
      return repeat(config, db, event.id)
    }
    throw error
  }
  let planned: Planned[]
  try {
    planned = await plan(config, db, receivers, {
      isFirst: ({ id }) => firstIds.has(id),
      canWait: waitUntil !== undefined
    })
  } catch (error) {
    leaveAll()
    throw error
  }
  if (!waitUntil) {
    return
  }
  const tools: HandlingTools = {
    db,
    emit,
    measure,
    waitUntil,
    reportError: (error) => waitUntil(Promise.reject(error))
  }
  for (const { destination, time } of planned) {
    waitUntil(takePlannedTurn(config, tools, destination, time))
  }
  if (first.length === 0) {
    return
  }
  waitUntil(
    (async () => {
      try {
        const secrets = groupBy(
          await readSecrets(db, "destinationId", [...firstIds]),
          ({ destinationId }) => destinationId
        )
        // Read last, so nothing comes between this and the requests.
        const [enabled, kept] = await Promise.all([readEnabled(db, [...firstIds]), findKept(db, first)])
        await Promise.all(
          made
            .filter(({ delivery }) => kept.has(delivery.id))
            .map(async ({ destination: seen, delivery: saved }) => {
              const delivery = { ...saved, ...taken }
              const destination = enabled.get(seen.id)
              try {
                // Somebody turned it off or changed its address since the event began, so it's for the scheduled job.
                if (destination?.url !== seen.url) {
                  await giveBack(tools, delivery)
                  return
                }
                await tryDelivery(config, tools, {
                  delivery,
                  destination,
                  event: row,
                  secrets: secrets.get(destination.id) ?? []
                })
              } catch (error) {
                tools.reportError(error)
              } finally {
                firstTries.leave(delivery.id)
              }
            })
        )
      } finally {
        leaveAll()
      }
    })()
  )
}
