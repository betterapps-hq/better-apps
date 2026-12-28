// The tries of deliveries, and what they mean for the destination. An address gets one event in a request, and a queue
// gets many in one call, so what a try came to is saved for several at once.
import type { WriteOperation } from "better-apps"
import type { Config } from "./config.js"
import type { Tools } from "./context.js"
import { toDelivery } from "./delivery.js"
import { readDestination } from "./destinations.js"
import { markOf } from "./encryption.js"
import { paceOf, sendToQueue } from "./queue.js"
import type { AttemptError, WebhookDelivery } from "./records.js"
import { isAccepted, sendRequest, type Answer, type NotMade } from "./request.js"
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
import { contains, hasTime, is, isAfter, isIn, isNot, isUntil } from "./where.js"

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

/** One try of one delivery, and how it went. */
export type Try = { delivery: DeliveryRow; event: EventRow; attempt: AttemptRow }

/** The longest that a receiver's `Retry-After` counts. */
const longestAskedMs = dayMs
/** How long a queue that gets too many calls is left alone when it doesn't say, in seconds. */
const usuallyAskedOfQueue = 60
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
  if (isOverTried(config, delivery)) {
    await giveUp(tools, destination, delivery, event)
    return "missed"
  }
  return tryDelivery(config, tools, { delivery, destination, event, secrets })
}

/** Whether all its tries were started before this one, so the last of them stopped halfway. */
export const isOverTried = ({ retryDelaysMs }: Config, { attemptCount }: DeliveryRow): boolean =>
  attemptCount > retryDelaysMs.length + 1

/** Ends a delivery whose last try stopped halfway. Otherwise one that makes the server stop each time never ends. */
export async function giveUp(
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
        where: stillTaken([delivery.id], delivery),
        update: { status: "failed", nextAttemptTime: null }
      }
    ]
  })
}

/** How a try went, for the log. */
export const toAttemptRow = (
  { statusCode, body }: Answer,
  about: { deliveryId: string; isManual: boolean; startTime: Date; error: AttemptError | null }
): AttemptRow => ({
  ...about,
  id: crypto.randomUUID(),
  durationMs: Date.now() - about.startTime.getTime(),
  statusCode,
  responseBody: body || null
})

const isNotMade = (error: AttemptError | NotMade | null): error is NotMade =>
  error === "NOT_SENT" || error === "UNREADABLE" || error === "NOT_OFFERED"

/** Makes a request for one delivery, and says how that went. Nothing is saved yet. */
export async function makeAttempt(
  config: Config,
  { delivery, destination, event, secrets }: Omit<Taken, "delivery"> & { delivery: Pick<DeliveryRow, "id"> },
  { isManual }: { isManual: boolean }
): Promise<{ attempt: AttemptRow; answer: Answer } | NotMade> {
  const startTime = new Date()
  const answer = destination.queue
    ? await sendToQueue(config, destination, event)
    : await sendRequest(config, destination, event, secrets)
  const { error } = answer
  return isNotMade(error)
    ? error
    : { attempt: toAttemptRow(answer, { deliveryId: delivery.id, isManual, startTime, error }), answer }
}

/** Tries a delivery to an address that's taken, and saves how it went. */
export async function tryDelivery(config: Config, tools: Tools, taken: Taken): Promise<Outcome> {
  const { delivery, destination, event } = taken
  const made = await makeAttempt(config, taken, { isManual: false })
  if (made === "NOT_SENT") {
    await giveBack(tools, delivery)
    return "unsent"
  }
  if (typeof made === "string") {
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
  const tries: [Try] = [{ delivery, event, attempt }]
  const isSaved = isAccepted(answer)
    ? await saveSuccess(config, tools, destination, tries)
    : await saveRefusal(config, tools, destination, tries, answer)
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

/** Deliveries that were taken together, as long as whoever took them still has them. */
export const stillTaken = (ids: readonly string[], { nextAttemptTime }: DeliveryRow) => [
  isIn("id", ids),
  is("status", "pending"),
  is("nextAttemptTime", nextAttemptTime)
]

/** Undoes that a delivery was taken, since it was never tried. */
export async function giveBack({ db }: Tools, delivery: DeliveryRow): Promise<void> {
  await db.incrementOne({
    model: deliveryModel,
    where: stillTaken([delivery.id], delivery),
    increment: { attemptCount: -1 },
    set: { nextAttemptTime: new Date() }
  })
}

/**
 * Saves how tries went, with what they told the app. Returns `false` when nothing was saved, because their deliveries
 * are gone, such as when somebody removed the destination, or because `first` changed nothing.
 */
export async function save(
  tools: Tools,
  attempts: readonly AttemptRow[],
  writes: readonly WriteOperation[],
  first?: WriteOperation
): Promise<boolean> {
  const { db } = tools
  const operations = [{ type: "createMany", model: attemptModel, data: attempts } as const, ...writes]
  try {
    return await db.batchWith({ queries: [], operations: first ? [first, ...operations] : operations })
  } catch (error) {
    const rows = await db.findMany<Pick<DeliveryRow, "id">>({
      model: deliveryModel,
      where: [
        isIn(
          "id",
          attempts.map(({ deliveryId }) => deliveryId)
        )
      ],
      select: ["id"]
    })
    const there = new Set(rows.map(({ id }) => id))
    const kept = attempts.filter(({ deliveryId }) => there.has(deliveryId))
    if (kept.length === attempts.length) {
      throw error
    }
    // An event that was too old for the log went with its delivery, and the others of the same call are still there.
    return kept.length > 0 && save(tools, kept, writes, first)
  }
}

/**
 * The destination, as long as it still has the address, or the queue and token, that this try went to. The token can
 * have been stored again with a new key meanwhile. For a queue without a token, any change to it counts as another place.
 */
const atSamePlace = ({ id, url, encryptedCredentials, updatedAt }: DestinationRow) => [
  is("id", id),
  is("url", url),
  ...(encryptedCredentials === null
    ? [is("encryptedCredentials", null), ...(url === null ? [is("updatedAt", updatedAt)] : [])]
    : [contains("encryptedCredentials", markOf(encryptedCredentials))])
]

/** Saves that a destination accepted some deliveries. A queue's are only sent in its turn, which goes on with the rest. */
export const saveSuccess = async (
  config: Config,
  tools: Tools,
  destination: DestinationRow,
  tries: readonly Try[]
): Promise<boolean> =>
  save(
    tools,
    tries.map(({ attempt }) => attempt),
    [
      toDelivered(tries.map(({ delivery }) => delivery)),
      ...toBack(config, destination, { hasTurn: destination.queue !== null })
    ]
  )

/** Says that deliveries arrived, also when another run took them over meanwhile. */
export const toDelivered = (deliveries: readonly Pick<DeliveryRow, "id">[]): WriteOperation => ({
  type: "updateMany",
  model: deliveryModel,
  where: [
    isIn(
      "id",
      deliveries.map(({ id }) => id)
    )
  ],
  update: { status: "delivered", nextAttemptTime: null }
})

/**
 * Says that a destination accepted something. Unless whoever says so has its turn and goes on, a run sends what waits:
 * at once, or when a queue can have its next call.
 */
export function toBack(
  config: Pick<Config, "holdMs" | "queues">,
  destination: DestinationRow,
  { hasTurn = false }: { hasTurn?: boolean } = {}
): WriteOperation[] {
  const now = new Date()
  return [
    // Another event can have been refused since this try began, so what the destination was then doesn't say it all.
    {
      type: "updateMany",
      model: destinationModel,
      where: [...atSamePlace(destination), hasTime("failingSince")],
      update: { failingSince: null, warnedAt: null }
    },
    // It was down and it's back, so nothing has to wait for its next try. What somebody is trying now stays theirs.
    ...(isDown(destination)
      ? [
          {
            type: "updateMany",
            model: deliveryModel,
            where: [is("destinationId", destination.id), isAfter("nextAttemptTime", after(now, config.holdMs))],
            update: { nextAttemptTime: now }
          } as const,
          ...(hasTurn ? [] : [wake([destination.id], after(now, paceOf(config, destination)))])
        ]
      : [])
  ]
}

/**
 * How long a queue wants no calls at all, or `null` when it didn't say that it gets too many. A customer's own code can
 * make too many too, which is no event's fault. So the whole queue waits then.
 */
export const findHoldMs = ({ statusCode, retryAfter }: Pick<Answer, "statusCode" | "retryAfter">): number | null =>
  statusCode === 429
    ? Math.min((Number.isFinite(retryAfter) ? retryAfter! : usuallyAskedOfQueue) * secondMs, longestAskedMs)
    : null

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
  field: Partial<Pick<DestinationRow, "status" | "statusReason" | "nextSendTime" | "updatedAt" | "warnedAt">>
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
          ...atSamePlace(destination),
          is("status", "enabled"),
          ...(type === "destination.disabled" ? [] : [is("failingSince", destination.failingSince)]),
          ...(type === "destination.failing" ? [is("warnedAt", null)] : [])
        ],
        update: field
      }
    ]
  })
}

/**
 * Saves that a destination refused deliveries that were taken together, in the same way and with as many tries behind
 * them. Those that were on their last try come one at a time, since the app hears of each.
 */
export async function saveRefusal(
  config: Config,
  tools: Tools,
  destination: DestinationRow,
  tries: readonly [Try, ...Try[]],
  answer: Pick<Answer, "statusCode" | "retryAfter">
): Promise<boolean> {
  const { db, emit } = tools
  const [{ delivery, attempt }] = tries
  const attempts = tries.map((each) => each.attempt)
  const now = new Date()
  const failing = { ...destination, failingSince: destination.failingSince ?? now }
  const failingMs = now.getTime() - failing.failingSince.getTime()
  const askedOfQueue = destination.queue && findHoldMs(answer)
  const isTooMany = askedOfQueue !== null
  const waitMs = askedOfQueue ?? findWaitMs(config, delivery, oldestOf(tries), answer.retryAfter)
  const isLong = failingMs >= config.pauseAfterMs
  const hasAnother = (isLong || waitMs === null) && (tries.length > 1 || (await isAnotherRefused(tools, delivery)))
  const pauses = isLong && hasAnother

  // Of many tries that fail at once, one makes the change and tells the app.
  const change = findStatusChange(attempt, destination, { now, failingMs, pauses })
  const isChanged = change !== null && (await saveChange(tools, destination, failing, change))
  const isGone = isChanged && change.type === "destination.disabled"
  // What was refused keeps waiting too when webhooks pauses its destination, so it gets all its tries again after that.
  const isOutOfTries = waitMs === null && !pauses && !isGone
  // A queue can say to come back at once, but no sooner than any other call.
  const next = after(now, Math.max(waitMs ?? 0, paceOf(config, destination)))
  if (isOutOfTries) {
    const about = await readDestination(db, { ...failing, ...(isChanged && change.field) })
    for (const { attempt: last, ...one } of tries) {
      emit(
        "delivery.failed",
        { destination: about, delivery: toFailed({ ...one, destination }, last) },
        { author: null }
      )
    }
  }
  const isOver = isOutOfTries || isGone
  const isSaved = await save(
    tools,
    attempts,
    [
      // One event that's refused by itself says nothing about the next one, so the destination starts with a clean slate.
      isOutOfTries && !hasAnother
        ? {
            type: "updateMany",
            model: destinationModel,
            where: [...atSamePlace(destination), is("failingSince", destination.failingSince)],
            update: { failingSince: null, warnedAt: null }
          }
        : {
            type: "updateMany",
            model: destinationModel,
            where: [...atSamePlace(destination), is("failingSince", null)],
            update: { failingSince: now }
          },
      ...(isOver ? [] : [isTooMany ? holdOff(destination, next) : wake([destination.id], nextLookOf(failing, next))])
    ],
    {
      type: "updateMany",
      model: deliveryModel,
      where: stillTaken(
        attempts.map(({ deliveryId }) => deliveryId),
        delivery
      ),
      update: isOver
        ? { status: "failed", nextAttemptTime: null }
        : { nextAttemptTime: next, ...(isTooMany && { attemptCount: delivery.attemptCount - 1 }) }
    }
  )
  if (!isSaved) {
    // They arrived when somebody sent them again, or start afresh, such as at a new address. So this is only for the log.
    await save(tools, attempts, [])
  }
  return isSaved
}

/** The event that's deleted first. */
const oldestOf = (tries: readonly [Try, ...Try[]]): EventRow =>
  tries.reduce((oldest, { event }) => (event.createdAt < oldest.createdAt ? event : oldest), tries[0].event)

/** While a destination is down, one event at a time finds out if it's back. */
const nextLookOf = (failing: DestinationRow, next: Date): Date =>
  isDown(failing) ? after(new Date(), spacingMs(failing)) : next

/** Leaves a queue alone until some time, whatever was planned for it. */
const holdOff = (destination: DestinationRow, until: Date): WriteOperation => ({
  type: "updateMany",
  model: destinationModel,
  where: [...atSamePlace(destination), is("status", "enabled")],
  update: { nextSendTime: until }
})

/** A delivery that ran out of tries, for the app to hear of. */
export const toFailed = (
  { delivery, destination, event }: Omit<Taken, "secrets">,
  last: AttemptRow | null
): WebhookDelivery => toDelivery({ ...delivery, status: "failed", nextAttemptTime: null }, { event, last, destination })
