// Customers' own queues: what they fill in, and the calls that put events in them.
import type { Config } from "./config.js"
import { refuseInput } from "./errors.js"
import type { QueueAdapter } from "./queueAdapter.js"
import { noAnswer, toAnswer, toPayload, userAgent, type Answer } from "./request.js"
import type { DestinationRow, EventRow, PlaceRow } from "./schema.js"
import { SendError } from "./sendError.js"
import { sendWithin } from "./sendFromApp.js"
import { secondMs } from "./times.js"
import { findUrlProblem } from "./url.js"

/** A destination that's a queue. */
export type QueueRow = Extract<DestinationRow, { url: null }>

/** How long after a call to a queue the next one can be. */
export const paceMs = ({ limits: { callsPerSecond } }: QueueAdapter): number => Math.ceil(secondMs / callsPerSecond)

/** How long a destination is left alone after a call. An address needs no time between its requests. */
export function paceOf({ queues }: Pick<Config, "queues">, { queue }: Pick<DestinationRow, "queue">): number {
  const adapter = queue && queues.get(queue.type)
  return adapter ? paceMs(adapter) : 0
}

/** Checks what somebody filled in for a queue, and encrypts its token for its destination. */
export async function readQueue(
  { queues, keyring }: Config,
  destinationId: string,
  input: { type: string }
): Promise<Extract<PlaceRow, { url: null }>> {
  const adapter = queues.get(input.type)
  if (!adapter) {
    return refuseInput(
      queues.size === 0
        ? "This app sends to addresses, and not to queues."
        : "Choose a kind of queue that this app offers.",
      ["queue", "type"]
    )
  }
  const { settings, credentials } = adapter.parse(input)
  return {
    url: null,
    queue: { ...settings, type: adapter.type },
    encryptedCredentials: credentials === null ? null : await keyring.encrypt(destinationId, credentials)
  }
}

/** A queue that's ready to be sent to. */
export type OpenQueue = {
  adapter: QueueAdapter
  to: Pick<Parameters<QueueAdapter["send"]>[1], "settings" | "credentials" | "orgId" | "destinationId">
}

/** Finds a queue's kind and reads its token, or says why it can't be sent to. */
export async function openQueue(
  { queues, keyring }: Config,
  { id, orgId, queue: { type, ...settings }, encryptedCredentials }: QueueRow
): Promise<OpenQueue | "NOT_OFFERED" | "UNREADABLE"> {
  const adapter = queues.get(type)
  if (!adapter) {
    return "NOT_OFFERED"
  }
  try {
    const credentials = encryptedCredentials === null ? null : await keyring.decrypt(id, encryptedCredentials)
    return { adapter, to: { settings, credentials, orgId, destinationId: id } }
  } catch {
    return "UNREADABLE"
  }
}

/** An event as a queue gets it: the same JSON that an address does. */
export type Message = { event: EventRow; body: string; bytes: number }

export function toMessage(event: EventRow): Message {
  const body = JSON.stringify(toPayload(event))
  return { event, body, bytes: new TextEncoder().encode(body).length }
}

/** The statuses that come without a body, which `Response` refuses to have one with. */
const withoutBody = [204, 205, 304]

/** `fetch` for a kind of queue, which makes its requests as those to an address are made. */
const createFetch =
  (config: Config): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init)
    if (request.method !== "POST") {
      throw new Error("A kind of queue can only make `POST` requests.")
    }
    if (findUrlProblem(request.url, config)) {
      throw new SendError("BLOCKED_ADDRESS")
    }
    const { statusCode, body, retryAfter } = await config.send({
      url: request.url,
      headers: { "user-agent": userAgent, ...Object.fromEntries(request.headers) },
      body: await request.text(),
      timeoutMs: config.timeoutMs
    })
    return new Response(withoutBody.includes(statusCode) ? null : body, {
      status: statusCode,
      headers: retryAfter === null ? {} : { "Retry-After": String(retryAfter) }
    })
  }

/** Makes one call, and says what it came to for each event, in the same order. */
export async function callQueue(
  config: Config,
  { adapter, to }: OpenQueue,
  messages: readonly Message[]
): Promise<Answer[]> {
  const { timeoutMs } = config
  let results
  try {
    results = await sendWithin(timeoutMs, async () =>
      adapter.send(
        messages.map(({ event, body }) => ({ id: event.id, body })),
        { ...to, fetch: createFetch(config), signal: AbortSignal.timeout(timeoutMs) }
      )
    )
  } catch (error) {
    if (error instanceof SendError) {
      return messages.map(() => noAnswer(error.code))
    }
    throw error
  }
  if (results.length !== messages.length) {
    throw new Error(`"${adapter.type}" answered for ${results.length} of ${messages.length} messages.`)
  }
  return results.map(toAnswer)
}

/** Puts one event in a queue, because somebody asked for that one. */
export async function sendToQueue(config: Config, destination: QueueRow, event: EventRow): Promise<Answer> {
  const queue = await openQueue(config, destination)
  if (typeof queue === "string") {
    return noAnswer(queue)
  }
  const message = toMessage(event)
  if (message.bytes > queue.adapter.limits.messageBytes) {
    return noAnswer("TOO_LARGE")
  }
  const [answer] = await callQueue(config, queue, [message])
  return answer!
}
