import type { SendWebhook } from "./options.js"
import { SendError } from "./sendError.js"

const isTimeout = (error: unknown) => error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)

/** Makes requests with the app's own `send`. One that never settles is given up on, so it can't stop the job. */
export function createCustomSend(send: SendWebhook): SendWebhook {
  return async (request) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const tooLate = new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new SendError("TIMEOUT")), request.timeoutMs)
    })
    try {
      return await Promise.race([send(request), tooLate])
    } catch (error) {
      if (error instanceof SendError) {
        throw error
      }
      // Its message can have the address in it, so only the kind of error is kept.
      throw new SendError(isTimeout(error) ? "TIMEOUT" : "UNREACHABLE")
    } finally {
      clearTimeout(timer)
    }
  }
}
