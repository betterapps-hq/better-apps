// What a receiver checks a webhook with. It needs nothing but the Web Crypto of a browser, a Worker or Node.
import type { Author } from "better-apps"
import { hasSigned, readSecret } from "./signature.js"

/** An event as a receiver gets it. */
export type WebhookEvent<Type extends string = string, Data = unknown> = {
  /** The same in every try, so a receiver can skip one it has handled. */
  id: string
  type: Type
  /** When it happened, as ISO text. */
  timestamp: string
  /** The organization it's about, or null for one outside any. */
  orgId: string | null
  /** Who did it, or null when nobody did. */
  author: Author | null
  /** Whether somebody only tried it out, so its data is made up. */
  isTest: boolean
  data: Data
}

/** Why a request isn't a webhook to trust. */
export type WebhookVerificationErrorCode = "MISSING_HEADERS" | "WRONG_SIGNATURE" | "TOO_OLD"

/** A request that isn't a webhook from whoever has the secret, or that was signed too long ago. Answer it with a 400. */
export class WebhookVerificationError extends Error {
  readonly code: WebhookVerificationErrorCode

  constructor(code: WebhookVerificationErrorCode, message: string) {
    super(message)
    this.name = "WebhookVerificationError"
    this.code = code
  }
}

const defaultToleranceSeconds = 5 * 60

/**
 * Checks who sent a webhook and when, and returns its event. It reads the request's body.
 *
 * It takes several secrets while a receiver changes over from one to the next. With `WebhookEventOf<typeof app>` as its
 * type, the event has the types of the app that sent it.
 *
 * Throws a `WebhookVerificationError` for a request that can't be trusted, and an ordinary error when none of the texts
 * is a secret.
 */
export async function verifyWebhook<Event extends WebhookEvent = WebhookEvent>(
  request: Request,
  secret: string | readonly string[],
  { toleranceSeconds = defaultToleranceSeconds }: { toleranceSeconds?: number | undefined } = {}
): Promise<Event> {
  const id = request.headers.get("webhook-id")
  const timestamp = request.headers.get("webhook-timestamp")
  const signature = request.headers.get("webhook-signature")
  if (!id || !timestamp || !signature) {
    throw new WebhookVerificationError("MISSING_HEADERS", "The request doesn't have the headers of a webhook.")
  }
  // Texts that aren't secrets don't count, so one that's wrong doesn't get in the way of another.
  const keys = [secret].flat().flatMap((text) => readSecret(text) ?? [])
  if (keys.length === 0) {
    throw new Error("None of these is a webhook secret. One starts with whsec_.")
  }
  const body = new Uint8Array(await request.arrayBuffer())
  if (!(await hasSigned(keys, { id, timestamp, body }, signature))) {
    throw new WebhookVerificationError("WRONG_SIGNATURE", "The webhook wasn't signed with this secret.")
  }
  // A text that isn't a number is never within it.
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= toleranceSeconds)) {
    throw new WebhookVerificationError("TOO_OLD", "The webhook was signed too long ago.")
  }
  return JSON.parse(new TextDecoder().decode(body))
}
