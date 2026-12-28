// Takes in what a source sends: checks it, saves it and only then answers. The app's code runs after that.
import type { RouteContext } from "better-apps"
import { notFound } from "./access.js"
import type { Config } from "./config.js"
import { SourceError } from "./errors.js"
import type { WebhooksEvents } from "./events.js"
import { handleReceived } from "./handleReceived.js"
import { toMessage } from "./message.js"
import { readBody } from "./readBody.js"
import { save } from "./received.js"

export async function receiveRequest(
  config: Config,
  { request, params, db, emit, now, waitUntil }: RouteContext<WebhooksEvents>
): Promise<Response> {
  const source = config.sources.get(params.source ?? "")
  if (!source) {
    throw notFound("source")
  }
  const body = await readBody(request, source.maxBodySize)
  let found: Awaited<ReturnType<typeof source.read>>
  try {
    found = await source.read({ url: request.url, headers: request.headers, body, secrets: source.secrets, now })
  } catch (error) {
    // An app's own kind of source can read JSON in its own way.
    throw error instanceof SyntaxError ? new SourceError("INVALID_BODY") : error
  }
  if (found instanceof Response) {
    return found
  }
  const message = toMessage(source, found)
  if (message) {
    const place = { id: crypto.randomUUID(), source: source.name }
    const hasRoom = config.firstHandling.take([place]).length > 0
    const leave = () => config.firstHandling.leave(place.id)
    const saved = await save(db, source.name, message, hasRoom).catch((error: unknown) => {
      leave()
      throw error
    })
    if (saved.taken) {
      const reportError = (error: unknown) => waitUntil(Promise.reject(error))
      waitUntil(handleReceived(config, { db, emit, waitUntil, reportError }, source, saved.taken).finally(leave))
    } else {
      leave()
    }
  }
  return new Response(null, { status: 200 })
}
