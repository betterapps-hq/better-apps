// Saving something that came in, and taking it to handle. Each step is one write that says what it expects, so of two
// that do the same at the same moment, one does it.
import type { DatabaseAdapter, Where, WriteOperation } from "better-apps"
import type { HandlingTools } from "./context.js"
import type { ReceivedEvent } from "./records.js"
import { receivedEventModel, type ReceivedRow } from "./schema.js"
import { after, hourMs, minuteMs, secondMs } from "./times.js"
import { is } from "./where.js"

/** How long the app's code has for one. */
export const handlingTimeMs = 5 * minuteMs
/** How long whoever handles one has it to themselves: a minute more, so a try is never over before its own time is. */
export const holdMs = handlingTimeMs + minuteMs
/** The waits after each failed try: twice as long each time, up to an hour, for 3 days. */
export const waitsMs: readonly number[] = [
  ...[30, 60, 120, 240, 480, 960, 1920].map((seconds) => seconds * secondMs),
  ...Array.from({ length: 71 }, () => hourMs)
]

/** All but the payload, which can be large. */
const receivedFields = [
  "id",
  "source",
  "connectionId",
  "orgId",
  "externalId",
  "type",
  "headers",
  "status",
  "attemptCount",
  "nextAttemptTime",
  "error",
  "createdAt",
  "handledAt"
] as const satisfies readonly (keyof ReceivedEvent)[]

export const withoutPayload = { select: receivedFields }

export const toReceivedEvent = ({ payload: _payload, ...event }: ReceivedRow): ReceivedEvent => event

/** What a request or a call hands over, checked and tidied. */
export type Message = { externalId: string; type: string; payload: unknown; headers: Record<string, string> }

/** Who sent something: a service of the app's own, whose organization `getOrgId` finds later, or a connection. */
export type Sender = Pick<ReceivedEvent, "source" | "connectionId" | "orgId">

/**
 * The customer that something is from: an organization with all its connections, or a connection in an app without
 * organizations. `null` for a service of the app's own.
 */
export const customerOf = ({ connectionId, orgId }: Omit<Sender, "source">): string | null =>
  connectionId === null ? null : (orgId ?? connectionId)

/** What a log says about an error. The customer reads that of a connection, and the app's inside isn't for them. */
export const shownError = ({ connectionId }: Pick<Sender, "connectionId">, message: string): string =>
  connectionId === null ? message : "The app couldn't handle this."

/**
 * The id of something from a source or a connection: the same for the same thing, in a form that fits every database's
 * key. Two customers can send the same thing without getting in each other's way.
 */
async function receivedIdOf({ source, connectionId }: Sender, externalId: string): Promise<string> {
  const content = new TextEncoder().encode(JSON.stringify([connectionId ?? source, externalId]))
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", content)).slice(0, 16)
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")
}

/** With all its tries ahead of it: taken by whoever writes this, or due for the scheduled job. */
function asNew(isTaken: boolean) {
  const now = new Date()
  return {
    status: "pending",
    attemptCount: isTaken ? 1 : 0,
    nextAttemptTime: isTaken ? after(now, holdMs) : now,
    error: null,
    handledAt: null
  } as const
}

export const readReceived = async (db: DatabaseAdapter, id: string): Promise<ReceivedRow | null> =>
  db.findOne<ReceivedRow>({ model: receivedEventModel, where: [is("id", id)] })

/** The first sentence of what a database said, without the values that a driver adds, which can hold the payload. */
function reasonOf(error: unknown): string {
  const { cause = error } = Object(error) as { cause?: unknown }
  return String(cause instanceof Error ? cause.message : cause).slice(0, 200)
}

/** Whether it had all its tries. One that the app's code refused for good didn't. */
const hasRunOut = ({ status, attemptCount }: ReceivedRow) => status === "failed" && attemptCount > waitsMs.length

/**
 * Saves something that came in, unless it's there already. With `isTaken`, whoever saves it handles it now, and gets it
 * back as `taken`.
 *
 * One that's there already and ran out of tries gets new ones, since somebody asked the sender to send it again.
 */
export async function save(
  db: DatabaseAdapter,
  { source, connectionId, orgId }: Sender,
  { externalId, type, payload, headers }: Message,
  isTaken: boolean
): Promise<{ id: string; taken: ReceivedRow | null; isRepeat: boolean }> {
  const id = await receivedIdOf({ source, connectionId, orgId }, externalId)
  const row = {
    id,
    source,
    connectionId,
    orgId,
    externalId,
    type,
    payload,
    headers,
    createdAt: new Date(),
    ...asNew(isTaken)
  }
  try {
    await db.create({ model: receivedEventModel, data: row })
    return { id, taken: isTaken ? row : null, isRepeat: false }
  } catch (error) {
    const before = await readReceived(db, id).catch(() => null)
    if (!before) {
      throw new Error(`Something that came in from "${source}" couldn't be saved: ${reasonOf(error)}`)
    }
    return { id, taken: hasRunOut(before) ? await takeAgain(db, before, isTaken) : null, isRepeat: true }
  }
}

/** Whether somebody is handling it at this moment. */
const isWithSomebody = ({ status, attemptCount, error, nextAttemptTime }: ReceivedRow) =>
  status === "pending" && attemptCount > 0 && error === null && nextAttemptTime !== null && nextAttemptTime > new Date()

/** Gives one all its tries again, unless somebody is handling it. Returns it when the caller has it now. */
export async function takeAgain(db: DatabaseAdapter, seen: ReceivedRow, isTaken = true): Promise<ReceivedRow | null> {
  if (isWithSomebody(seen)) {
    return null
  }
  const update = asNew(isTaken)
  const changed = await db.updateMany({
    model: receivedEventModel,
    where: [
      is("id", seen.id),
      is("status", seen.status),
      is("attemptCount", seen.attemptCount),
      is("nextAttemptTime", seen.nextAttemptTime),
      is("handledAt", seen.handledAt)
    ],
    update
  })
  return changed > 0 && isTaken ? { ...seen, ...update } : null
}

/** Leaves out what's from a removed connection. A long log goes a part at a time, and nothing in it is handled anymore. */
export const isStillConnected: Where = {
  anyOf: [[is("connectionId", null)], [{ field: "connectionId", matches: [is("removedAt", null)] }]]
}

/** Something that came in, as long as whoever took it still has it. */
export const stillTaken = ({ id, attemptCount, nextAttemptTime }: ReceivedEvent) => [
  is("id", id),
  is("status", "pending"),
  is("attemptCount", attemptCount),
  is("nextAttemptTime", nextAttemptTime)
]

/** Gives up on one, and tells the app in the same write. */
export async function giveUp({ db, emit }: HandlingTools, seen: ReceivedEvent, error: string): Promise<void> {
  const change = { orgId: seen.orgId, status: "failed", nextAttemptTime: null, error } as const
  const write: WriteOperation = {
    type: "updateMany",
    model: receivedEventModel,
    where: stillTaken(seen),
    update: change
  }
  emit("receivedEvent.failed", { receivedEvent: { ...seen, ...change } }, { author: null })
  await db.batchWith({ queries: [], operations: [write] })
}

/** Has one wait for its next try, or gives up on it when that was the last. */
export async function waitOrGiveUp(
  tools: HandlingTools,
  seen: ReceivedEvent,
  { error, since }: { error: string; since: Date }
): Promise<void> {
  const waitMs = waitsMs[seen.attemptCount - 1]
  if (waitMs === undefined) {
    return giveUp(tools, seen, error)
  }
  await tools.db.updateMany({
    model: receivedEventModel,
    where: stillTaken(seen),
    update: { orgId: seen.orgId, nextAttemptTime: after(since, waitMs), error }
  })
}

/**
 * Takes one that's due for its next try. When the last one stopped halfway, that counts as a failed try, with the same
 * wait and the same end. Otherwise something that makes the server stop each time would do so forever.
 */
export async function takeDue(tools: HandlingTools, seen: ReceivedEvent): Promise<ReceivedRow | null> {
  const { attemptCount, error, nextAttemptTime } = seen
  if (attemptCount > 0 && error === null && nextAttemptTime) {
    const since = after(nextAttemptTime, -holdMs)
    const waitMs = waitsMs[attemptCount - 1]
    if (waitMs === undefined || after(since, waitMs) > new Date()) {
      await waitOrGiveUp(tools, seen, { error: shownError(seen, "The server stopped before this was done."), since })
      return null
    }
  }
  return tools.db.incrementOne<ReceivedRow>({
    model: receivedEventModel,
    where: [...stillTaken(seen), isStillConnected],
    increment: { attemptCount: 1 },
    set: { nextAttemptTime: after(new Date(), holdMs), error: null }
  })
}
