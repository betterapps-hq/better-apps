import type { AttemptError } from "./records.js"

/** Why nothing came back. With `NOT_SENT` the platform allowed no more requests, so it wasn't a try. */
export class SendError extends Error {
  readonly code: AttemptError | "NOT_SENT"

  constructor(code: AttemptError | "NOT_SENT") {
    super(code)
    this.name = "SendError"
    this.code = code
  }
}
