import { BetterAppsError, type InputIssue } from "better-apps"

/** Why something that was sent to a source isn't taken in. */
export type SourceErrorCode = "MISSING_HEADERS" | "WRONG_SIGNATURE" | "TOO_OLD" | "INVALID_BODY"

/** Why a connection didn't take what was sent to it. */
export type Refusal = SourceErrorCode | "NO_SECRET" | "RATE_LIMITED"

/** The codes webhooks answers with. */
export type WebhooksErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT"
  | "LIMIT_EXCEEDED"
  | "PAYLOAD_TOO_LARGE"
  | Refusal

/** The statuses of webhooks' own codes. Core knows those of the others, and `INVALID_BODY` is a 400. */
const statuses: Partial<Record<WebhooksErrorCode, number>> = {
  MISSING_HEADERS: 401,
  WRONG_SIGNATURE: 401,
  TOO_OLD: 401,
  NO_SECRET: 401,
  PAYLOAD_TOO_LARGE: 413
}

/** An error webhooks returns on purpose. */
export class WebhooksError extends BetterAppsError {
  declare readonly code: WebhooksErrorCode

  constructor(
    code: WebhooksErrorCode,
    message: string = code,
    options: { issues?: readonly InputIssue[] | undefined; retryAfter?: number | undefined } = {}
  ) {
    super(code, message, { ...options, status: statuses[code] })
    this.name = "WebhooksError"
  }
}

const refusals: Record<SourceErrorCode, string> = {
  MISSING_HEADERS: "This request has no signature.",
  WRONG_SIGNATURE: "The signature doesn't match the secret.",
  TOO_OLD: "This request was signed more than 5 minutes ago.",
  INVALID_BODY: "The body must be a JSON object with an id and a type."
}

/** What a kind of source throws for a request that it doesn't take. The sender gets the code and a sentence that says why. */
export class SourceError extends WebhooksError {
  declare readonly code: SourceErrorCode

  constructor(code: SourceErrorCode) {
    super(code, refusals[code])
    this.name = "SourceError"
  }
}

/** Why a connection refused something, for its page. Other errors, such as a database that's away, aren't about that. */
export function refusalOf(error: unknown): Refusal | null {
  if (error instanceof SourceError) {
    return error.code
  }
  const code = error instanceof WebhooksError ? error.code : null
  return code === "NO_SECRET" || code === "RATE_LIMITED" ? code : null
}

/**
 * What `handle` throws for an event that will never work, such as one about something the app doesn't know. It isn't
 * tried again, and the log shows the message.
 */
export class NonRetryableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "NonRetryableError"
  }
}

/**
 * What a kind of queue throws when the app itself can't send, such as with a key that its cloud no longer takes. It isn't
 * the customer's fault, so their events wait without using up a try, and `onError` hears of it. The message can't have a
 * secret in it.
 */
export class QueueSetupError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "QueueSetupError"
  }
}

/** Refuses a field of the input, with what to do about it. */
export function refuseInput(message: string, path: (string | number)[]): never {
  throw new WebhooksError("INVALID_INPUT", message, { issues: [{ message, path }] })
}
