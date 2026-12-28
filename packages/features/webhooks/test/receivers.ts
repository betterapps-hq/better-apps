// Receivers that a test decides about, instead of real ones on the internet.
import type { SendResult, SendWebhook } from "../src/index.js"

export type SentRequest = Parameters<SendWebhook>[0] & {
  /** What was in the body. */
  event: { id: string; type: string; data: unknown } & Record<string, unknown>
}

/** What a receiver does: answers with a status, isn't there, takes too long, or something of its own. */
export type Behavior =
  | number
  | "unreachable"
  | "timeout"
  | ((request: SentRequest) => Promise<Partial<SendResult> | number> | Partial<SendResult> | number)

export function createReceivers() {
  const requests: SentRequest[] = []
  const behaviors = new Map<string, Behavior>()
  let open = 0
  let mostOpen = 0

  const answer = async (request: SentRequest): Promise<SendResult> => {
    const behavior = behaviors.get(request.url) ?? 200
    if (behavior === "unreachable") {
      throw new Error(`connect ECONNREFUSED ${request.url}`)
    }
    if (behavior === "timeout") {
      throw new DOMException("It took too long.", "TimeoutError")
    }
    const given = typeof behavior === "function" ? await behavior(request) : behavior
    return {
      statusCode: 200,
      body: "",
      retryAfter: null,
      ...(typeof given === "number" ? { statusCode: given } : given)
    }
  }

  const send: SendWebhook = async (given) => {
    const request = { ...given, event: JSON.parse(given.body) as SentRequest["event"] }
    requests.push(request)
    open += 1
    mostOpen = Math.max(mostOpen, open)
    try {
      return await answer(request)
    } finally {
      open -= 1
    }
  }

  return {
    send,
    requests,
    /** The requests that one address got. */
    to: (url: string) => requests.filter((request) => request.url === url),
    /** Says what an address does from now on. */
    set: (url: string, behavior: Behavior) => void behaviors.set(url, behavior),
    /** The most requests that were open at the same time. */
    get mostOpen() {
      return mostOpen
    }
  }
}

/** A promise that a test settles, such as to hold up an answer. */
export function createLatch() {
  let open: () => void = () => undefined
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}
