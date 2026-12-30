// Customers' own queues: what they fill in, and the calls that put events in them.
import type { Measure } from "better-apps"
import { longestQueueAnswer } from "./answer.js"
import type { Config } from "./config.js"
import { refuseInput } from "./errors.js"
import type { QueueAdapter, QueueTarget } from "./queueAdapter.js"
import { measureSend, noAnswer, toAnswer, toPayload, userAgent, type Answer } from "./request.js"
import type { DestinationRow, EventRow, PlaceRow } from "./schema.js"
import { SendError } from "./sendError.js"
import { isTimeout, sendWithin, waitWithin } from "./sendFromApp.js"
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

/** Has a kind of queue try what somebody filled in, for as long as it can take to send something. */
async function checkQueue(config: Config, adapter: QueueAdapter, to: OpenQueue["to"]): Promise<void> {
  const { timeoutMs } = config
  try {
    await waitWithin(timeoutMs, async () =>
      adapter.check?.({ ...to, fetch: createFetch(config), signal: AbortSignal.timeout(timeoutMs) })
    )
  } catch (error) {
    if (error instanceof SendError || isTimeout(error)) {
      refuseInput("The service of this queue didn't answer. Try again in a minute.", ["queue"])
    }
    throw error
  }
}

/** Checks what somebody filled in for a queue, and encrypts its token for its destination. */
export async function readQueue(
  config: Config,
  { id, orgId }: Pick<DestinationRow, "id" | "orgId">,
  input: { type: string }
): Promise<Extract<PlaceRow, { url: null }>> {
  const { queues, keyring } = config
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
  await checkQueue(config, adapter, { settings, credentials, orgId, destinationId: id })
  return {
    url: null,
    queue: { ...settings, type: adapter.type },
    encryptedCredentials: credentials === null ? null : await keyring.encrypt(id, credentials)
  }
}

/** A queue that's ready to be sent to. */
export type OpenQueue = {
  adapter: QueueAdapter
  to: Omit<QueueTarget, "fetch" | "signal">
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

/** Two characters that JSON takes as they are, but not every service for queues does. JSON can also have their codes. */
const writeAsCodes = (json: string): string => json.replaceAll("\ufffe", "\\ufffe").replaceAll("\uffff", "\\uffff")

/** An event as a queue gets it: the same JSON that an address does. */
export type Message = { event: EventRow; body: string; bytes: number }

export function toMessage(event: EventRow): Message {
  const body = writeAsCodes(JSON.stringify(toPayload(event)))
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
      timeoutMs: config.timeoutMs,
      maxAnswerBytes: longestQueueAnswer
    })
    return new Response(withoutBody.includes(statusCode) ? null : body, {
      status: statusCode,
      headers: retryAfter === null ? {} : { "Retry-After": String(retryAfter) }
    })
  }

/** Makes one call, and says what it came to for each event, in the same order. It throws a `QueueSetupError` as it is. */
export async function callQueue(
  config: Config,
  measure: Measure,
  { adapter, to }: OpenQueue,
  messages: readonly Message[]
): Promise<Answer[]> {
  const { timeoutMs } = config
  return measureSend(measure, adapter.type, async () => {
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
  })
}

/** Puts one event in a queue, because somebody asked for that one. */
export async function sendToQueue(
  config: Config,
  measure: Measure,
  destination: QueueRow,
  event: EventRow
): Promise<Answer> {
  const queue = await openQueue(config, destination)
  if (typeof queue === "string") {
    return noAnswer(queue)
  }
  const message = toMessage(event)
  if (message.bytes > queue.adapter.limits.messageBytes) {
    return noAnswer("TOO_LARGE")
  }
  const [answer] = await callQueue(config, measure, queue, [message])
  return answer!
}
