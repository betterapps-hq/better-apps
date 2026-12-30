import type { Measure } from "better-apps"
import { longestAnswer, readText } from "./answer.js"
import type { Config } from "./config.js"
import type { SendResult } from "./options.js"
import type { AttemptError } from "./records.js"
import type { EventRow, SecretRow } from "./schema.js"
import { SendError } from "./sendError.js"
import { sign } from "./signature.js"
import { secondMs } from "./times.js"
import { findUrlProblem } from "./url.js"
import type { WebhookEvent } from "./verify.js"

/**
 * Why a request was never made: the platform allows no more of them, the secret or the token can't be read, or the app
 * no longer offers that kind of queue. None of these uses up a try.
 */
export type NotMade = "NOT_SENT" | "UNREADABLE" | "NOT_OFFERED"

/** What one request came to for an event. */
export type Answer =
  | (SendResult & { error: null })
  | { statusCode: null; body: null; retryAfter: null; error: AttemptError | NotMade }

export const noAnswer = (error: AttemptError | NotMade): Answer => ({
  statusCode: null,
  body: null,
  retryAfter: null,
  error
})

/** What came back, with only the start of a long body. The app's own `send` may give all of it. */
export const toAnswer = ({ statusCode, body, retryAfter }: SendResult): Answer => ({
  statusCode,
  body: readText(new TextEncoder().encode(body.slice(0, longestAnswer))),
  retryAfter,
  error: null
})

export const userAgent = "BetterApps-Webhooks"

export const isAccepted = ({ statusCode }: { statusCode: number | null }): boolean =>
  statusCode !== null && statusCode >= 200 && statusCode < 300

/**
 * Records one request in the app's telemetry: the kind of destination, and how it went. Never where it went or what was
 * in it. A call to a queue answers for each of its events, and the first that was refused says how it went.
 */
export async function measureSend<Answers extends readonly Answer[]>(
  measure: Measure,
  destinationType: string,
  send: () => Promise<Answers>
): Promise<Answers> {
  return measure("send", async (span) => {
    span.setAttributes({ "better_apps.destination_type": destinationType })
    const answers = await send()
    const answer = answers.find((each) => !isAccepted(each)) ?? answers[0]
    if (answer && answer.statusCode !== null) {
      span.setAttributes({ "http.response.status_code": answer.statusCode })
    }
    if (answer && !isAccepted(answer)) {
      span.fail(answer.error ?? String(answer.statusCode))
    }
    return answers
  })
}

/** What an event's requests have in their body. Core has already left out what never leaves the app. */
export const toPayload = ({ id, type, timestamp, orgId, author, isTest, data }: EventRow): WebhookEvent => ({
  id,
  type,
  timestamp: timestamp.toISOString(),
  orgId,
  author,
  isTest,
  data
})

/** The secrets themselves, or `null` when one of them can't be read. */
async function openSecrets(
  { keyring }: Config,
  destinationId: string,
  secrets: readonly SecretRow[]
): Promise<string[] | null> {
  try {
    return await Promise.all(
      secrets.map(async ({ encryptedSecret }) => keyring.decrypt(destinationId, encryptedSecret))
    )
  } catch {
    return null
  }
}

/** Sends an event to an address once, signed with each of the destination's secrets that count. */
export async function sendRequest(
  config: Config,
  measure: Measure,
  {
    destination: { id, url },
    event,
    secrets
  }: { destination: { id: string; url: string }; event: EventRow; secrets: readonly SecretRow[] }
): Promise<Answer> {
  const opened = await openSecrets(config, id, secrets)
  if (!opened || opened.length === 0) {
    return noAnswer("UNREADABLE")
  }
  // It was checked when it was entered, maybe by an earlier version of the app or with other options.
  if (findUrlProblem(url, config)) {
    return noAnswer("BLOCKED_ADDRESS")
  }
  const body = JSON.stringify(toPayload(event))
  const timestamp = String(Math.floor(Date.now() / secondMs))
  const headers = {
    "Content-Type": "application/json",
    "User-Agent": userAgent,
    "Webhook-Id": event.id,
    "Webhook-Timestamp": timestamp,
    "Webhook-Signature": await sign(opened, { id: event.id, timestamp, body })
  }
  const [answer] = await measureSend(measure, "url", async (): Promise<[Answer]> => {
    try {
      const { timeoutMs } = config
      return [toAnswer(await config.send({ url, headers, body, timeoutMs, maxAnswerBytes: longestAnswer }))]
    } catch (error) {
      if (error instanceof SendError) {
        return [noAnswer(error.code)]
      }
      throw error
    }
  })
  return answer
}
