import { BetterAppsError, type StandardSchemaIssue } from "better-apps"

/** The codes workflows answer with. */
export type WorkflowsErrorCode =
  | "UNAUTHENTICATED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | "PAYLOAD_TOO_LARGE"
  | "CONFLICT"
  | "CLOSED"
  | "TAKEN"
  | "LIMIT_EXCEEDED"
  | "RATE_LIMITED"
  | "NOT_APPROVED"
  | "REJECTED_BY_HOOK"

const statuses: Partial<Record<WorkflowsErrorCode, number>> = {
  CLOSED: 409,
  TAKEN: 409,
  NOT_APPROVED: 409,
  PAYLOAD_TOO_LARGE: 413
}

/**
 * An error workflows return on purpose. A before hook throws one to refuse a call with its code, such as `FORBIDDEN`; any
 * other error from a hook becomes `REJECTED_BY_HOOK`.
 */
export class WorkflowsError extends BetterAppsError {
  declare readonly code: WorkflowsErrorCode

  constructor(
    code: WorkflowsErrorCode,
    message: string = code,
    options: {
      issues?: readonly StandardSchemaIssue[] | undefined
      retryAfter?: number | undefined
      cause?: unknown
    } = {}
  ) {
    super(code, message, { ...options, status: statuses[code] })
    this.name = "WorkflowsError"
  }
}

/** Refuses input that doesn't fit, with what's wrong with it. */
export function refuseInput(message: string, issues?: readonly StandardSchemaIssue[]): never {
  throw new WorkflowsError("INVALID_INPUT", message, { issues })
}
