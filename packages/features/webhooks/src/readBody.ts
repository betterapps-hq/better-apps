import { WebhooksError } from "./errors.js"
import { joinBytes } from "./hmac.js"

export const tooLarge = () => new WebhooksError("PAYLOAD_TOO_LARGE", "This request is too large.")

/** Reads a request's body, up to `limit` bytes. It stops there, also when the sender says that it's smaller. */
export async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) {
    throw tooLarge()
  }
  const reader = request.body?.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (let next = await reader?.read(); next?.value; next = await reader?.read()) {
    size += next.value.length
    if (size > limit) {
      // The sender may be gone already, and that changes nothing here.
      void reader?.cancel().catch(() => undefined)
      throw tooLarge()
    }
    parts.push(next.value)
  }
  return joinBytes(parts)
}
