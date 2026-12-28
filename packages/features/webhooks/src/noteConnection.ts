// What a connection's own row says about its requests, and refusing one that sends too much.
import type { DatabaseAdapter } from "better-apps"
import type { Config } from "./config.js"
import { toConnection } from "./connections.js"
import type { Tools } from "./context.js"
import type { Refusal } from "./errors.js"
import type { Source } from "./resolveSources.js"
import { connectionModel, receivedEventModel, type ConnectionRow } from "./schema.js"
import { after, hourMs, minuteMs } from "./times.js"
import { is, isFrom } from "./where.js"

/** How long a connection that sent too much is refused, before its hour is looked at again. */
const limitedMs = 10 * minuteMs
/** The part of the limit after which one process looks at the hour, however soon that is. */
const lookAfter = 1 / 10

/** Whether the last thing a connection sent was refused, as far as its row knows. */
const wasRefused = ({ lastRefusedAt, lastReceivedAt }: ConnectionRow) =>
  lastRefusedAt !== null && (lastReceivedAt === null || lastRefusedAt > lastReceivedAt)

/**
 * Writes when something last came in or was refused, once a minute at most. Only what comes in after a refusal doesn't
 * wait, so nobody is told that a connection fails when it works. Returns whether it wrote.
 */
async function note(
  db: DatabaseAdapter,
  connection: ConnectionRow,
  field: "lastReceivedAt" | "lastRefusedAt",
  more: Partial<ConnectionRow> = {}
): Promise<boolean> {
  const now = new Date()
  const last = connection[field]
  const isNews = field === "lastReceivedAt" && wasRefused(connection)
  if (last && now < after(last, minuteMs) && !isNews) {
    return false
  }
  const changed = await db.updateMany({
    model: connectionModel,
    // Of many requests at once, one writes it.
    where: [is("id", connection.id), is(field, last)],
    update: { [field]: now, ...more }
  })
  return changed > 0
}

/** Lets whoever set a connection up see that something was refused, and why. */
export async function noteRefusal(db: DatabaseAdapter, connection: ConnectionRow, reason: Refusal): Promise<void> {
  await note(db, connection, "lastRefusedAt", { lastRefusal: reason })
}

/**
 * Notes that something came in, and refuses a connection for a while once it sent all that it may in an hour. Counting
 * that hour reads all of it, so it's done once a minute, and sooner when much comes in.
 */
export async function noteReceived(
  config: Config,
  { db, emit }: Pick<Tools, "db" | "emit">,
  { maxPerHour }: Source,
  connection: ConnectionRow
): Promise<void> {
  const { sentSinceLook } = config
  const sent = (sentSinceLook.get(connection.id) ?? 0) + 1
  sentSinceLook.set(connection.id, sent)
  if (!(await note(db, connection, "lastReceivedAt")) && sent < maxPerHour * lookAfter) {
    return
  }
  sentSinceLook.delete(connection.id)
  const now = new Date()
  const sentInHour = await db.count({
    model: receivedEventModel,
    where: [is("connectionId", connection.id), isFrom("createdAt", after(now, -hourMs))]
  })
  if (sentInHour < maxPerHour) {
    return
  }
  const change = { limitedUntil: after(now, limitedMs) }
  // The app hears it once, and again only after an hour in which nothing had to be refused.
  if (!connection.limitedUntil || after(connection.limitedUntil, hourMs) < now) {
    emit(
      "connection.limited",
      { connection: toConnection(config, { ...connection, ...change }, true) },
      { author: null }
    )
  }
  await db.batchWith({
    queries: [],
    operations: [
      {
        type: "updateMany",
        model: connectionModel,
        // Of many requests that see it at once, one does this, so the app hears it once.
        where: [is("id", connection.id), is("limitedUntil", connection.limitedUntil)],
        update: change
      }
    ]
  })
}
