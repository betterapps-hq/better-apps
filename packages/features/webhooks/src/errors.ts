import { BetterAppsError, type InputIssue } from "better-apps"

/** The codes webhooks answers with. */
export type WebhooksErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT"
  | "LIMIT_EXCEEDED"

/** An error webhooks returns on purpose. */
export class WebhooksError extends BetterAppsError {
  declare readonly code: WebhooksErrorCode

  constructor(
    code: WebhooksErrorCode,
    message: string = code,
    options: { issues?: readonly InputIssue[] | undefined } = {}
  ) {
    super(code, message, options)
    this.name = "WebhooksError"
  }
}

/** Refuses a field of the input, with what to do about it. */
export function refuseInput(message: string, path: (string | number)[]): never {
  throw new WebhooksError("INVALID_INPUT", message, { issues: [{ message, path }] })
}
