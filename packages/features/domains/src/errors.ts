import { BetterAppsError } from "better-apps"

/** The codes domains answers with. */
export type DomainsErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT"
  | "TAKEN"
  | "LIMIT_EXCEEDED"
  | "RATE_LIMITED"
  | "PROVIDER_ERROR"

const statuses: Partial<Record<DomainsErrorCode, number>> = { TAKEN: 409, PROVIDER_ERROR: 502 }

/** An error domains returns on purpose. `PROVIDER_ERROR` answers 502, since the provider failed rather than the call. */
export class DomainsError extends BetterAppsError {
  declare readonly code: DomainsErrorCode

  constructor(code: DomainsErrorCode, message: string = code, options: { cause?: unknown; retryAfter?: number } = {}) {
    super(code, message, { ...options, status: statuses[code] })
    this.name = "DomainsError"
  }
}
