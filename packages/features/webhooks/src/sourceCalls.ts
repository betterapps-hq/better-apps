// Reading what the app's sources are and what came in from them, and handling something again.
import type { DatabaseAdapter } from "better-apps"
import { notFound, requireActor, requireManager } from "./access.js"
import type { ReceivedEventPage } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { toPage, toPageQuery } from "./cursor.js"
import { WebhooksError } from "./errors.js"
import { handleReceived } from "./handleReceived.js"
import type { Parsed } from "./inputs.js"
import { pageSize } from "./limits.js"
import { toMessage } from "./message.js"
import { readReceived, save, takeAgain, toReceivedEvent, withoutPayload } from "./received.js"
import type { ReceivedEvent, ReceivedEventWithPayload, WebhookSource } from "./records.js"
import type { Source } from "./resolveSources.js"
import { receivedEventModel, type ReceivedRow } from "./schema.js"
import { is, isBefore, isFrom, isIn } from "./where.js"

/** Whether a caller can see the app's sources and what came in from them. The app's own server code always can. */
const canManageSources = async (config: Config, { actor, trusted }: Context): Promise<boolean> =>
  trusted || (actor !== null && (await config.canManageSources({ actor })))

const toSource = ({ path }: Config, { name, type, events }: Source): WebhookSource => ({
  name,
  type,
  events: events ? [...events] : ["*"],
  path: `${path}/sources/${name}/received-events`
})

/** Someone who only manages their organization's webhooks gets an empty list, since the sources are the app's own. */
export async function listSources(config: Config, context: Context): Promise<{ sources: WebhookSource[] }> {
  if (await canManageSources(config, context)) {
    return { sources: [...config.sources.values()].map((source) => toSource(config, source)) }
  }
  await requireManager(config, context)
  return { sources: [] }
}

export async function getSource(
  config: Config,
  context: Context,
  input: Parsed<"source">
): Promise<{ source: WebhookSource }> {
  const source = config.sources.get(input.source)
  if (source && (await canManageSources(config, context))) {
    return { source: toSource(config, source) }
  }
  await requireManager(config, context)
  throw notFound("source")
}

export async function listSourceEvents(
  config: Config,
  context: Context,
  { source, status, from, to, direction = "desc", cursor, limit = pageSize }: Parsed<"listSourceEvents">
): Promise<ReceivedEventPage> {
  if (!(await canManageSources(config, context))) {
    requireActor(context)
    throw new WebhooksError("FORBIDDEN", "You can't see what the app gets from this source.")
  }
  const rows = await context.db.findMany<ReceivedEvent>({
    model: receivedEventModel,
    where: [
      is("source", source),
      ...(status ? [isIn("status", status)] : []),
      ...(from ? [isFrom("createdAt", from)] : []),
      ...(to ? [isBefore("createdAt", to)] : [])
    ],
    ...toPageQuery("createdAt", { direction, cursor, limit }),
    ...withoutPayload
  })
  // The log of a source that's gone from the code stays readable for as long as it has anything.
  if (rows.length === 0 && !config.sources.has(source) && !(await hasLog(context.db, source))) {
    throw notFound("source")
  }
  const { page, cursor: next } = toPage("createdAt", rows, limit)
  return { receivedEvents: page, cursor: next }
}

const hasLog = async (db: DatabaseAdapter, source: string): Promise<boolean> =>
  (await db.findOne({ model: receivedEventModel, where: [is("source", source)], select: ["id"] })) !== null

/** Something that came in, for whoever can see it. For anyone else it isn't there. */
async function requireReceived(config: Config, context: Context, id: string): Promise<ReceivedRow> {
  if (!context.trusted) {
    requireActor(context)
  }
  const row = (await canManageSources(config, context)) ? await readReceived(context.db, id) : null
  if (!row) {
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

/** Takes in something that the app has from elsewhere, as if its sender had sent it, and waits until it's handled. */
export async function receive(
  config: Config,
  context: Context,
  { source: name, ...found }: Parsed<"receive">
): Promise<{ receivedEvent: ReceivedEvent | null; isRepeat: boolean }> {
  const source = config.sources.get(name)
  if (!source) {
    throw notFound("source")
  }
  const message = toMessage(source, found)
  if (!message) {
    return { receivedEvent: null, isRepeat: false }
  }
  const { id, taken, isRepeat } = await save(context.db, name, message, true)
  return { receivedEvent: await handleNow(config, context, source, taken, id), isRepeat }
}
