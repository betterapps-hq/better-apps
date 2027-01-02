import type { StandardSchemaIssue } from "better-apps"
import { BetterAppsError } from "better-apps/errors"
import type { TakenReason } from "./records"

/** The codes scheduling answers with. */
export type SchedulingErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "TAKEN"
  | "FULL"
  | "CLOSED"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "REJECTED_BY_HOOK"

const statuses: { [Code in SchedulingErrorCode]?: number } = { TAKEN: 409, FULL: 409, CLOSED: 409 }

/** One reason a call is refused. When a resource is in the way, its `reason` says how. */
export type Issue = StandardSchemaIssue & { reason?: TakenReason | undefined }

type ErrorOptions = { issues?: readonly Issue[] | undefined; cause?: unknown }

/** An error scheduling returns on purpose. A before hook throws one to refuse a call with its code, such as `FORBIDDEN`. */
export class SchedulingError extends BetterAppsError {
  declare readonly code: SchedulingErrorCode

  constructor(code: SchedulingErrorCode, message: string = code, options: ErrorOptions = {}) {
    super(code, message, { ...options, status: statuses[code] })
    this.name = "SchedulingError"
  }
}

/** Refuses input that doesn't fit. With a `path`, it's about that field. */
export function refuseInput(message: string, path?: readonly PropertyKey[]): never {
  throw new SchedulingError("INVALID_INPUT", message, path && { issues: [{ message, path }] })
}

export type Thing = "booking" | "event" | "event type" | "resource" | "schedule" | "series"

/** Refuses something that isn't there, or that the caller can't know is there. What someone opens goes by `refuseHidden`. */
export function notFound(what: Thing): never {
  throw new SchedulingError("NOT_FOUND", `That ${what} doesn't exist, or you can't see it.`)
}

export function forbid(message: string): never {
  throw new SchedulingError("FORBIDDEN", message)
}
