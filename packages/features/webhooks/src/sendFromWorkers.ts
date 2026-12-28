import { longestAnswer, readRetryAfter, readText } from "./answer.js"
import type { SendWebhook } from "./options.js"
import { SendError } from "./sendError.js"

/** Reads the start of an answer, and gives up on the rest. */
async function readStart(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  const start = new Uint8Array(longestAnswer)
  let size = 0
  while (reader && size < longestAnswer) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    const part = value.subarray(0, longestAnswer - size)
    start.set(part, size)
    size += part.length
  }
  // It isn't waited for: a receiver that never ends its answer may not end this either.
  void reader?.cancel().catch(() => undefined)
  return readText(start.subarray(0, size))
}

const isOutOfRequests = (error: unknown) => error instanceof Error && /too many subrequests/i.test(error.message)

/** Makes requests on Cloudflare Workers, which refuses private addresses itself. */
export function createWorkersSend(): SendWebhook {
  return async ({ url, headers, body, timeoutMs }) => {
    // Covers the connection and the whole answer, however slowly it comes.
    const signal = AbortSignal.timeout(timeoutMs)
    try {
      const response = await fetch(url, { method: "POST", headers, body, redirect: "manual", signal })
      return {
        statusCode: response.status,
        body: await readStart(response),
        retryAfter: readRetryAfter(response.headers.get("retry-after"))
      }
    } catch (error) {
      if (isOutOfRequests(error)) {
        throw new SendError("NOT_SENT")
      }
      throw new SendError(signal.aborted ? "TIMEOUT" : "UNREACHABLE")
    }
  }
}
