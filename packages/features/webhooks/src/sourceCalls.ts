// Reading what the app's sources are and what came in from them, and handling something again.
import type { DatabaseAdapter, Where } from "better-apps"
import { findConnection, notFound, requireActor, requireConnection, requireManager } from "./access.js"
import type { ReceivedEventPage } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { toPage, toPageQuery } from "./cursor.js"
import { refuseInput, WebhooksError } from "./errors.js"
import { handleReceived } from "./handleReceived.js"
import type { Parsed } from "./inputs.js"
import { pageSize } from "./limits.js"
import { toMessage } from "./message.js"
import { readReceived, save, takeAgain, toReceivedEvent, withoutPayload, type Sender } from "./received.js"
import type { ReceivedEvent, ReceivedEventWithPayload, WebhookSource } from "./records.js"
import type { Source } from "./resolveSources.js"
import { receivedEventModel, type ReceivedRow } from "./schema.js"
import { is, isBefore, isFrom, isIn } from "./where.js"

/** Whether a caller can see what came in from every source and connection. The app's own server code always can. */
const canManageSources = async (config: Config, { actor, trusted }: Context): Promise<boolean> =>
  trusted || (actor !== null && (await config.canManageSources({ actor })))

function toSource({ path }: Config, { name, type, events, secretFrom, hasConnections }: Source): WebhookSource {
  const about = { name, type, events: events ? [...events] : ["*"], secretFrom }
  return hasConnections
    ? { ...about, hasConnections, path: null }
    : { ...about, hasConnections, path: `${path}/sources/${name}/received-events` }
}

/** Someone who only manages their organization's webhooks sees what they can connect. The others are the app's own. */
export async function listSources(config: Config, context: Context): Promise<{ sources: WebhookSource[] }> {
  const canSeeAll = await canManageSources(config, context)
  if (!canSeeAll) {
    await requireManager(config, context)
  }
  const sources = [...config.sources.values()].filter(({ hasConnections }) => canSeeAll || hasConnections)
  return { sources: sources.map((source) => toSource(config, source)) }
}

export async function getSource(
  config: Config,
  context: Context,
  input: Parsed<"source">
): Promise<{ source: WebhookSource }> {
  const { sources } = await listSources(config, context)
  const source = sources.find(({ name }) => name === input.source)
  if (!source) {
    throw notFound("source")
  }
  return { source }
}

/** Reads a page of what came in from a source or a connection. */
async function readLog(
  { db }: Context,
  whose: Where,
  {
    status,
    from,
    to,
    direction = "desc",
    cursor,
    limit = pageSize
  }: Omit<Parsed<"listConnectionEvents">, "connectionId">
): Promise<ReceivedEventPage> {
  const rows = await db.findMany<ReceivedEvent>({
    model: receivedEventModel,
    where: [
      whose,
      ...(status ? [isIn("status", status)] : []),
      ...(from ? [isFrom("createdAt", from)] : []),
      ...(to ? [isBefore("createdAt", to)] : [])
    ],
    ...toPageQuery("createdAt", { direction, cursor, limit }),
    ...withoutPayload
  })
  const { page, cursor: next } = toPage("createdAt", rows, limit)
  return { receivedEvents: page, cursor: next }
}

export async function listSourceEvents(
  config: Config,
  context: Context,
  { source, ...which }: Parsed<"listSourceEvents">
): Promise<ReceivedEventPage> {
  if (!(await canManageSources(config, context))) {
    requireActor(context)
    throw new WebhooksError("FORBIDDEN", "You can't see what the app gets from this source.")
  }
  const log = await readLog(context, is("source", source), which)
  // The log of a source that's gone from the code stays readable for as long as it has anything.
  if (log.receivedEvents.length === 0 && !config.sources.has(source) && !(await hasLog(context.db, source))) {
    throw notFound("source")
  }
  return log
}

export async function listConnectionEvents(
  config: Config,
  context: Context,
  { connectionId, ...which }: Parsed<"listConnectionEvents">
): Promise<ReceivedEventPage> {
  const { id } = await requireConnection(config, context, connectionId)
  return readLog(context, is("connectionId", id), which)
}

const hasLog = async (db: DatabaseAdapter, source: string): Promise<boolean> =>
  (await db.findOne({ model: receivedEventModel, where: [is("source", source)], select: ["id"] })) !== null

/** Something that came in, for whoever can see it. For anyone else it isn't there. */
async function requireReceived(config: Config, context: Context, id: string): Promise<ReceivedRow> {
  if (!context.trusted) {
    requireActor(context)
  }
  const row = await readReceived(context.db, id)
  const canSee = async ({ connectionId }: ReceivedRow) =>
    (await canManageSources(config, context)) ||
    (connectionId !== null && (await findConnection(config, context, connectionId)) !== null)
  if (!row || !(await canSee(row))) {
    throw notFound("received event")
  }
  return row
}

export async function getReceivedEvent(
  config: Config,
  context: Context,
  { receivedEventId }: Parsed<"receivedEvent">
): Promise<{ receivedEvent: ReceivedEventWithPayload }> {
  return { receivedEvent: await requireReceived(config, context, receivedEventId) }
}

/** Handles something again and waits for how it goes. One that's being handled at this moment stays as it is. */
export async function updateReceivedEvent(
  config: Config,
  context: Context,
  { receivedEventId }: Parsed<"updateReceivedEvent">
): Promise<{ receivedEvent: ReceivedEvent }> {
  const row = await requireReceived(config, context, receivedEventId)
  const source = config.sources.get(row.source)
  if (!source) {
    throw new WebhooksError("NOT_FOUND", "This source is no longer in the app, so nothing can handle this again.")
  }
  return { receivedEvent: await handleNow(config, context, source, await takeAgain(context.db, row), row.id) }
}

/** Handles what the caller has taken, if anything, and reads how it is after that. */
async function handleNow(
  config: Config,
  context: Context,
  source: Source,
  taken: ReceivedRow | null,
  id: string
): Promise<ReceivedEvent> {
  if (taken) {
    await handleReceived(config, context, source, taken)
  }
  const row = await readReceived(context.db, id)
  if (!row) {
    // Its organization was removed meanwhile, or it became too old.
    throw notFound("received event")
  }
  return toReceivedEvent(row)
}

/** Who the app says that something is from: a service of its own by name, or a connection by its id. */
async function requireSender(
  config: Config,
  context: Context,
  { source: name = "", connectionId }: Pick<Parsed<"receive">, "source" | "connectionId">
): Promise<{ sender: Sender; source: Source }> {
  if (connectionId !== undefined) {
    const { source: ofConnection, orgId } = await requireConnection(config, context, connectionId)
    const source = config.sources.get(ofConnection)
    if (!source?.hasConnections) {
      throw notFound("connection")
    }
    return { sender: { source: ofConnection, connectionId, orgId }, source }
  }
  const source = config.sources.get(name)
  if (!source) {
    throw notFound("source")
  }
  if (source.hasConnections) {
    return refuseInput("Customers connect this source. Pass the `connectionId` of one instead.", ["source"])
  }
  return { sender: { source: name, connectionId: null, orgId: null }, source }
}

/** Takes in something that the app has from elsewhere, as if its sender had sent it, and waits until it's handled. */
export async function receive(
  config: Config,
  context: Context,
  { source: name, connectionId, ...found }: Parsed<"receive">
): Promise<{ receivedEvent: ReceivedEvent | null; isRepeat: boolean }> {
  const { sender, source } = await requireSender(config, context, { source: name, connectionId })
  const message = toMessage(source, found)
  if (!message) {
    return { receivedEvent: null, isRepeat: false }
  }
  const { id, taken, isRepeat } = await save(context.db, sender, message, true)
  return { receivedEvent: await handleNow(config, context, source, taken, id), isRepeat }
}
