// Takes in what a sender sends: checks it, saves it and only then answers. The app's code runs after that.
import type { RouteContext } from "better-apps"
import { notFound } from "./access.js"
import type { Config } from "./config.js"
import { refusalOf, SourceError, WebhooksError } from "./errors.js"
import type { WebhooksEvents } from "./events.js"
import { handleReceived } from "./handleReceived.js"
import { toMessage } from "./message.js"
import { noteReceived, noteRefusal } from "./noteConnection.js"
import { readBody } from "./readBody.js"
import { customerOf, save, type Message, type Sender } from "./received.js"
import type { Source } from "./resolveSources.js"
import { connectionModel, type ConnectionRow } from "./schema.js"
import { readSecrets } from "./storedSecrets.js"
import { secondMs } from "./times.js"
import { is } from "./where.js"

type Context = RouteContext<WebhooksEvents>

/** Reads a request that one of the secrets signed: what to save, or `null` for a type that the app doesn't want. */
async function read(
  source: Source,
  { request, now }: Context,
  body: Uint8Array<ArrayBuffer>,
  secrets: readonly string[]
): Promise<Message | Response | null> {
  try {
    const found = await source.read({ url: request.url, headers: request.headers, body, secrets, now })
    return found instanceof Response ? found : toMessage(source, found)
  } catch (error) {
    // An app's own kind of source can read JSON in its own way.
    throw error instanceof SyntaxError ? new SourceError("INVALID_BODY") : error
  }
}

/** Saves what came in, and has the app's code handle it once the sender has its answer. */
async function take(
  config: Config,
  { db, emit, measure, waitUntil }: Context,
  source: Source,
  sender: Sender,
  message: Message
): Promise<void> {
  const place = { id: crypto.randomUUID(), customer: customerOf(sender) }
  const hasRoom = config.firstHandling.take([place]).length > 0
  const leave = () => config.firstHandling.leave(place.id)
  const saved = await save(db, sender, message, hasRoom).catch((error: unknown) => {
    leave()
    throw error
  })
  if (saved.taken) {
    const reportError = (error: unknown) => waitUntil(Promise.reject(error))
    waitUntil(handleReceived(config, { db, emit, measure, waitUntil, reportError }, source, saved.taken).finally(leave))
  } else {
    leave()
  }
}

const accepted = () => new Response(null, { status: 200 })

/** Takes in what a service of the app's own sends. */
export async function receiveFromSource(config: Config, context: Context): Promise<Response> {
  const source = config.sources.get(context.params.source ?? "")
  if (!source || source.hasConnections) {
    throw notFound("source")
  }
  const body = await readBody(context.request, source.maxBodySize)
  const found = await read(source, context, body, source.secrets)
  if (found instanceof Response) {
    return found
  }
  if (found) {
    await take(config, context, source, { source: source.name, connectionId: null, orgId: null }, found)
  }
  return accepted()
}

/** The secrets of a connection that can be read. One that can't be doesn't stop the others. */
async function openSecrets({ keyring }: Config, { db }: Context, { id }: ConnectionRow) {
  const rows = await readSecrets(db, "connectionId", [id])
  const secrets = await Promise.all(
    rows.map(async ({ encryptedSecret }) => keyring.decrypt(id, encryptedSecret).catch(() => null))
  )
  const readable = secrets.filter((secret) => secret !== null)
  return { secrets: readable, hasUnreadable: readable.length < rows.length }
}

/** Reads a request to a connection, or says why it's refused. */
async function readSigned(
  config: Config,
  context: Context,
  source: Source,
  connection: ConnectionRow
): Promise<Message | Response | null> {
  const { limitedUntil } = connection
  if (limitedUntil && limitedUntil > context.now) {
    throw new WebhooksError("RATE_LIMITED", "This connection got too much within an hour. Try again later.", {
      retryAfter: (limitedUntil.getTime() - context.now.getTime()) / secondMs
    })
  }
  const body = await readBody(context.request, source.maxBodySize)
  const { secrets, hasUnreadable } = await openSecrets(config, context, connection)
  if (secrets.length === 0 && !hasUnreadable) {
    throw new WebhooksError("NO_SECRET", "This connection has no secret yet, so it takes nothing.")
  }
  try {
    return await read(source, context, body, secrets)
  } catch (error) {
    // It can be signed with the secret that can't be read. So the sender hears that it's not its fault, and tries again.
    throw hasUnreadable && error instanceof SourceError && error.code === "WRONG_SIGNATURE"
      ? new Error(
          `A secret of the webhook connection ${connection.id} can't be read. Put the \`encryptionKey\` back that stored it, or add the secret again.`
        )
      : error
  }
}

/** Takes in what a customer's own system sends. */
export async function receiveFromConnection(config: Config, context: Context): Promise<Response> {
  const { db, params, waitUntil } = context
  const connection = await db.findOne<ConnectionRow>({
    model: connectionModel,
    where: [is("id", params.connectionId ?? ""), is("removedAt", null)]
  })
  const source = connection && config.sources.get(connection.source)
  if (!connection || !source?.hasConnections) {
    throw notFound("connection")
  }
  let found: Message | Response | null
  try {
    found = await readSigned(config, context, source, connection)
  } catch (error) {
    const refusal = refusalOf(error)
    if (refusal) {
      waitUntil(noteRefusal(db, connection, refusal))
    }
    throw error
  }
  if (found instanceof Response) {
    return found
  }
  if (found) {
    const { id: connectionId, orgId } = connection
    await take(config, context, source, { source: source.name, connectionId, orgId }, found)
  }
  waitUntil(noteReceived(config, context, source, connection))
  return accepted()
}
