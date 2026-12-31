// Another app, which gets everything that the café's webhooks send.
import type { SendWebhook } from "@better-apps/webhooks"
import { setClock } from "./clock"

type Sent = Parameters<SendWebhook>[0]

/** What it says to something it gets: a status, or that nobody answers, right away or ever. */
type Reply = number | "nothing" | "too late"

type Replies = (sent: Sent) => Reply | Promise<Reply>

const takesAll: Replies = () => 200
/** How long it takes to answer. */
const usualMs = 200

let replies = takesAll
let received: Sent[] = []

/** Sends something there, in place of a request over the network. */
export const receive: SendWebhook = async (sent) => {
  received.push(sent)
  const reply = await replies(sent)
  setClock(Date.now() + (reply === "too late" ? sent.timeoutMs : usualMs))
  if (typeof reply === "number") {
    return { statusCode: reply, body: "", retryAfter: null }
  }
  throw reply === "too late" ? new DOMException("It took too long.", "TimeoutError") : new TypeError("Nobody’s there.")
}

/** Changes what the other app says from now on. */
export function replyWith(next: Reply | Replies): void {
  replies = typeof next === "function" ? next : () => next
}

/** What the other app got, the first one first. */
export const everythingReceived = (): readonly Sent[] => received

/** Has it take everything again, with nothing there yet. */
export function emptyReceiver(): void {
  replies = takesAll
  received = []
}
