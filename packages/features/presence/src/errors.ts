import { BetterAppsError, type StandardSchemaIssue } from "better-apps"

/** The codes presence answers with. */
export type PresenceErrorCode =
  | "UNAUTHENTICATED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | "LIMIT_EXCEEDED"
  | "RATE_LIMITED"

/** An error presence returns on purpose. */
export class PresenceError extends BetterAppsError {
  declare readonly code: PresenceErrorCode

  constructor(
    code: PresenceErrorCode,
    message: string = code,
    options: { issues?: readonly StandardSchemaIssue[] | undefined; retryAfter?: number; cause?: unknown } = {}
  ) {
    super(code, message, options)
    this.name = "PresenceError"
  }
}
