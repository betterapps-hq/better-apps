import { QueueSetupError } from "./errors.js"
import type { SendWebhook } from "./options.js"
import { SendError } from "./sendError.js"

export const isTimeout = (error: unknown): boolean =>
  error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)

/** Waits for code that reaches another system. When it never settles it's given up on, with a `TIMEOUT`. */
export async function waitWithin<Result>(timeoutMs: number, run: () => Promise<Result>): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLate = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new SendError("TIMEOUT")), timeoutMs)
  })
  try {
    return await Promise.race([run(), tooLate])
  } finally {
    clearTimeout(timer)
  }
}

/** Waits for code that sends something, for so long that it can't stop the job. What goes wrong is a `SendError`. */
export async function sendWithin<Result>(timeoutMs: number, send: () => Promise<Result>): Promise<Result> {
  try {
    return await waitWithin(timeoutMs, send)
  } catch (error) {
    if (error instanceof SendError || error instanceof QueueSetupError) {
      throw error
    }
    // Its message can have the address or a token in it, so only the kind of error is kept.
    throw new SendError(isTimeout(error) ? "TIMEOUT" : "UNREACHABLE")
  }
}

/** Makes requests with the app's own `send`. */
export const createCustomSend =
  (send: SendWebhook): SendWebhook =>
  async (request) =>
    sendWithin(request.timeoutMs, async () => send(request))
