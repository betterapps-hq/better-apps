import { BetterAppsError, type StandardSchemaIssue } from "better-apps"

/** The codes short links answer with. `TAKEN` is a link's code that another link has. */
export type ShortLinksErrorCode = "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "INVALID_INPUT" | "TAKEN"

const statuses: Partial<Record<ShortLinksErrorCode, number>> = { TAKEN: 409 }

/** An error short links return on purpose. */
export class ShortLinksError extends BetterAppsError {
  declare readonly code: ShortLinksErrorCode

  constructor(
    code: ShortLinksErrorCode,
    message: string = code,
    options: { issues?: readonly StandardSchemaIssue[] | undefined; cause?: unknown } = {}
  ) {
    super(code, message, { ...options, status: statuses[code] })
    this.name = "ShortLinksError"
  }
}
