// One try of one delivery, and what it means for the destination.
import type { WriteOperation } from "better-apps"
import type { Config } from "./config.js"
import type { Tools } from "./context.js"
import { toDelivery } from "./delivery.js"
import { readDestination } from "./destinations.js"
import type { WebhookDelivery } from "./records.js"
import { isAccepted, sendRequest, type Answer } from "./request.js"
import { isDown, spacingMs, wake } from "./schedule.js"
import {
  attemptModel,
  deliveryModel,
  destinationModel,
  eventModel,
  type AttemptRow,
  type DeliveryRow,
  type DestinationRow,
  type EventRow,
  type SecretRow
} from "./schema.js"
import { readSecrets } from "./storedSecrets.js"
import { after, dayMs, hourMs, longestJitter, longestScheduleMs, secondMs } from "./times.js"
import { hasTime, is, isAfter, isNot, isUntil } from "./where.js"

/** A delivery that somebody has taken to try, with all that a try needs. */
export type Taken = {
  delivery: DeliveryRow
  destination: DestinationRow
  event: EventRow
  secrets: readonly SecretRow[]
}

/**
 * How a try went: `missed` when another run had it or it's gone, `unreadable` when its secret can't be read, and
 * `unsent` when the platform allows no more requests. The last two don't use up a try.
 */
export type Outcome = "accepted" | "refused" | "missed" | "unreadable" | "unsent"

/** The longest that a receiver's `Retry-After` counts. */
const longestAskedMs = dayMs
/** How long a destination accepts nothing before the app hears of it. */
const warnAfterMs = hourMs

/** Takes a delivery that's due, so nobody else tries it meanwhile. When this process stops, it's due again after that. */
async function take({ db }: Tools, { holdMs }: Config, deliveryId: string): Promise<DeliveryRow | null> {
  const now = new Date()
  return db.incrementOne<DeliveryRow>({
    model: deliveryModel,
    where: [is("id", deliveryId), is("status", "pending"), isUntil("nextAttemptTime", now)],
    increment: { attemptCount: 1 },
    set: { nextAttemptTime: after(now, holdMs) }
  })
}

/** Takes a delivery and tries it. */
export async function takeAndTry(
  config: Config,
  tools: Tools,
  destination: DestinationRow,
  deliveryId: string
): Promise<Outcome> {
  const { db } = tools
  const delivery = await take(tools, config, deliveryId)
  if (!delivery) {
    return "missed"
  }
  const [event, secrets] = await Promise.all([
    db.findOne<EventRow>({ model: eventModel, where: [is("id", delivery.eventId)] }),
    readSecrets(db, "destinationId", [destination.id])
  ])
  if (!event) {
    return "missed"
  }
  if (delivery.attemptCount > config.retryDelaysMs.length + 1) {
    await giveUp(tools, destination, delivery, event)
    return "missed"
  }
  return tryDelivery(config, tools, { delivery, destination, event, secrets })
}

/** Ends a delivery whose last try stopped halfway. Otherwise one that makes the server stop each time never ends. */
async function giveUp(
  { db, emit }: Tools,
  destination: DestinationRow,
  delivery: DeliveryRow,
  event: EventRow
): Promise<void> {
  const [last = null] = await db.findMany<AttemptRow>({
    model: attemptModel,
    where: [is("deliveryId", delivery.id)],
    sortBy: { field: "startTime", direction: "desc" },
    limit: 1
  })
  const about = await readDestination(db, destination)
  emit(
    "delivery.failed",
    { destination: about, delivery: toFailed({ delivery, destination, event }, last) },
    { author: null }
  )
  await db.batchWith({
    queries: [],
    operations: [
      {
        type: "updateMany",
        model: deliveryModel,
        where: stillTaken(delivery),
        update: { status: "failed", nextAttemptTime: null }
      }
    ]
  })
}

/** Makes a delivery's request, and says how that went. Nothing is saved yet. */
export async function makeAttempt(
  config: Config,
  { delivery, destination, event, secrets }: Omit<Taken, "delivery"> & { delivery: Pick<DeliveryRow, "id"> },
  { isManual }: { isManual: boolean }
): Promise<{ attempt: AttemptRow; answer: Answer } | "unsent" | "unreadable"> {
  const startTime = new Date()
  const answer = await sendRequest(config, destination, event, secrets)
  const { statusCode, error, body } = answer
  if (error === "NOT_SENT") {
    return "unsent"
  }
  if (error === "UNREADABLE") {
    return "unreadable"
  }
  const attempt: AttemptRow = {
    id: crypto.randomUUID(),
    deliveryId: delivery.id,
    isManual,
    startTime,
    durationMs: Date.now() - startTime.getTime(),
    statusCode,
    error,
    responseBody: body || null
  }
  return { attempt, answer }
}

/** Tries a delivery that's taken, and saves how it went. */
export async function tryDelivery(config: Config, tools: Tools, taken: Taken): Promise<Outcome> {
  const { delivery, destination } = taken
  const made = await makeAttempt(config, taken, { isManual: false })
  if (made === "unsent") {
    await giveBack(tools, delivery)
    return "unsent"
  }
  if (made === "unreadable") {
    await giveBack(tools, delivery)
    if (await isRemoved(tools, destination)) {
      return "missed"
    }
    tools.reportError(
      new Error(
        `The secret of webhook destination ${destination.id} can't be read, so its events wait. Put back the \`encryptionKey\` it was stored with, or rotate the secret with \`keepPreviousHours: 0\`.`
      )
    )
    return "unreadable"
  }
  const { attempt, answer } = made
  const isSaved = isAccepted(answer)
    ? await saveSuccess(config, tools, taken, attempt)
    : await saveRefusal(config, tools, taken, attempt, answer)
  if (!isSaved) {
    return "missed"
  }
  return isAccepted(answer) ? "accepted" : "refused"
}

/** Whether somebody removed a destination meanwhile, and its secrets with it. */
async function isRemoved({ db }: Tools, { id }: DestinationRow): Promise<boolean> {
  const row = await db.findOne<Pick<DestinationRow, "removedAt">>({
    model: destinationModel,
    where: [is("id", id)],
    select: ["removedAt"]
  })
  return !row || row.removedAt !== null
}

/** A delivery, as long as whoever took it still has it. */
const stillTaken = ({ id, nextAttemptTime }: DeliveryRow) => [
  is("id", id),
  is("status", "pending"),
  is("nextAttemptTime", nextAttemptTime)
]

/** Undoes that a delivery was taken, since it was never tried. */
export async function giveBack({ db }: Tools, delivery: DeliveryRow): Promise<void> {
  await db.incrementOne({
    model: deliveryModel,
    where: stillTaken(delivery),
    increment: { attemptCount: -1 },
    set: { nextAttemptTime: new Date() }
  })
}

/**
 * Saves how a try went, with what it told the app. Returns `false` when nothing was saved, because its delivery is gone,
 * such as when somebody removed the destination, or because `first` changed nothing.
 */
async function save(
  { db }: Tools,
  attempt: AttemptRow,
  writes: readonly WriteOperation[],
  first?: WriteOperation
): Promise<boolean> {
  const operations = [{ type: "create", model: attemptModel, data: attempt } as const, ...writes]
  try {
    return await db.batchWith({ queries: [], operations: first ? [first, ...operations] : operations })
  } catch (error) {
    const isThere = await db.findOne({
      model: deliveryModel,
      where: [is("id", attempt.deliveryId)],
      select: ["id"]
    })
    if (isThere) {
      throw error
    }
    return false
  }
}

/** The destination, as long as it still has the address that this try went to. */
const atSameAddress = ({ id, url }: DestinationRow) => [is("id", id), is("url", url)]

const saveSuccess = async (
  config: Config,
  tools: Tools,
  { delivery, destination }: Taken,
  attempt: AttemptRow
): Promise<boolean> => save(tools, attempt, [toDelivered(delivery), ...toBack(config, destination)])

/** Says that a delivery arrived, also when another run took it over meanwhile. */
export const toDelivered = ({ id }: Pick<DeliveryRow, "id">): WriteOperation => ({
  type: "updateMany",
  model: deliveryModel,
  where: [is("id", id)],
  update: { status: "delivered", nextAttemptTime: null }
})

/** Says that a destination accepted something. */
export function toBack({ holdMs }: Pick<Config, "holdMs">, destination: DestinationRow): WriteOperation[] {
  const now = new Date()
  return [
    // Another event can have been refused since this try began, so what the destination was then doesn't say it all.
    {
      type: "updateMany",
      model: destinationModel,
      where: [...atSameAddress(destination), hasTime("failingSince")],
      update: { failingSince: null, warnedAt: null }
    },
    // It was down and it's back, so nothing has to wait for its next try. What somebody is trying now stays theirs.
    ...(isDown(destination)
      ? [
          {
            type: "updateMany",
            model: deliveryModel,
            where: [is("destinationId", destination.id), isAfter("nextAttemptTime", after(now, holdMs))],
            update: { nextAttemptTime: now }
          } as const,
          wake([destination.id], now)
        ]
      : [])
  ]
}

/** How long until the next try, or `null` when there are none left. */
function findWaitMs(
  { retryDelaysMs, retentionMs }: Config,
  { attemptCount }: DeliveryRow,
  { createdAt }: EventRow,
  retryAfter: number | null
): number | null {
  const [delay, ...later] = retryDelaysMs.slice(attemptCount - 1)
  if (delay === undefined) {
    return null
  }
  const asked = retryAfter !== null && Number.isFinite(retryAfter) ? retryAfter * secondMs : 0
  // The event is deleted at some point, and the tries after this one have to come before that.
  const roomMs = after(createdAt, retentionMs - longestScheduleMs(later)).getTime() - Date.now()
  // Up to a tenth longer, so a receiver that comes back doesn't get everything in the same second.
  return Math.max(delay * (1 + Math.random() * longestJitter), Math.min(asked, longestAskedMs, roomMs))
}

/** Whether another event that still waits was refused too. One that's always refused doesn't mean the receiver is down. */
async function isAnotherRefused({ db }: Tools, { id, destinationId }: DeliveryRow): Promise<boolean> {
  const others = await db.findMany({
    model: deliveryModel,
    where: [
      is("destinationId", destinationId),
      hasTime("nextAttemptTime"),
      isNot("id", id),
      // One that's only being tried for the first time has none yet, and one that somebody asked for doesn't count.
      { from: attemptModel, field: "deliveryId", isMany: true, matches: [is("isManual", false)] }
    ],
    limit: 1,
    select: ["id"]
  })
  return others.length > 0
}

/** What a refusal changes about its destination, besides since when it fails. */
type StatusChange = {
  field: Partial<DestinationRow>
  type: "destination.disabled" | "destination.paused" | "destination.failing"
}

function findStatusChange(
  { statusCode }: AttemptRow,
  { warnedAt }: DestinationRow,
  { now, failingMs, pauses }: { now: Date; failingMs: number; pauses: boolean }
): StatusChange | null {
  if (statusCode === 410) {
    // The next run gives up on what waits.
    const field = { status: "disabled", statusReason: "gone", nextSendTime: now, updatedAt: now } as const
    return { field, type: "destination.disabled" }
  }
  if (pauses) {
    const field = { status: "paused", statusReason: "failing", nextSendTime: null, updatedAt: now } as const
    return { field, type: "destination.paused" }
  }
  return failingMs >= warnAfterMs && !warnedAt ? { field: { warnedAt: now }, type: "destination.failing" } : null
}

/** Changes the destination and tells the app, only while nobody else has. Returns whether it did. */
async function saveChange(
  { db, emit }: Tools,
  destination: DestinationRow,
  failing: DestinationRow,
  { type, field }: StatusChange
): Promise<boolean> {
  emit(type, { destination: await readDestination(db, { ...failing, ...field }) }, { author: null })
  return db.batchWith({
    queries: [],
    operations: [
      {
        type: "updateMany",
        model: destinationModel,
        where: [
          ...atSameAddress(destination),
          is("status", "enabled"),
          ...(type === "destination.disabled" ? [] : [is("failingSince", destination.failingSince)]),
          ...(type === "destination.failing" ? [is("warnedAt", null)] : [])
        ],
        update: field
      }
    ]
  })
}

async function saveRefusal(
  config: Config,
  tools: Tools,
  { delivery, destination, event }: Taken,
  attempt: AttemptRow,
  { retryAfter }: Answer
): Promise<boolean> {
  const { db, emit } = tools
  const now = new Date()
  const failing = { ...destination, failingSince: destination.failingSince ?? now }
  const failingMs = now.getTime() - failing.failingSince.getTime()
  const waitMs = findWaitMs(config, delivery, event, retryAfter)
  const isLong = failingMs >= config.pauseAfterMs
  const hasAnother = (isLong || waitMs === null) && (await isAnotherRefused(tools, delivery))
  const pauses = isLong && hasAnother

  // Of many tries that fail at once, one makes the change and tells the app.
  const change = findStatusChange(attempt, destination, { now, failingMs, pauses })
  const isChanged = change !== null && (await saveChange(tools, destination, failing, change))
  const isGone = isChanged && change.type === "destination.disabled"
  // What was refused keeps waiting too when webhooks pauses its destination, so it gets all its tries again after that.
  const isOutOfTries = waitMs === null && !pauses && !isGone
  const next = after(now, waitMs ?? 0)
  if (isOutOfTries) {
    const about = await readDestination(db, { ...failing, ...(isChanged && change.field) })
    emit(
      "delivery.failed",
      { destination: about, delivery: toFailed({ delivery, destination, event }, attempt) },
      { author: null }
    )
  }
  const isSaved = await save(
    tools,
    attempt,
    [
      // One event that's refused by itself says nothing about the next one, so the destination starts with a clean slate.
      isOutOfTries && !hasAnother
        ? {
            type: "updateMany",
            model: destinationModel,
            where: [...atSameAddress(destination), is("failingSince", destination.failingSince)],
            update: { failingSince: null, warnedAt: null }
          }
        : {
            type: "updateMany",
            model: destinationModel,
            where: [...atSameAddress(destination), is("failingSince", null)],
            update: { failingSince: now }
          },
      ...(isOutOfTries || isGone
        ? []
        : [wake([destination.id], isDown(failing) ? after(now, spacingMs(failing)) : next)])
    ],
    {
      type: "updateMany",
      model: deliveryModel,
      where: stillTaken(delivery),
      update: isOutOfTries || isGone ? { status: "failed", nextAttemptTime: null } : { nextAttemptTime: next }
    }
  )
  if (!isSaved) {
    // It arrived when somebody sent it again, or it starts afresh, such as at a new address. So this try is only for the log.
    await save(tools, attempt, [])
  }
  return isSaved
}

/** A delivery that ran out of tries, for the app to hear of. */
const toFailed = ({ delivery, destination, event }: Omit<Taken, "secrets">, last: AttemptRow | null): WebhookDelivery =>
  toDelivery({ ...delivery, status: "failed", nextAttemptTime: null }, { event, last, destination })
