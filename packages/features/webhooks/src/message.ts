// What a source found in a request, checked and made fit for every database.
import type { SourceMessage } from "./defineSource.js"
import { SourceError } from "./errors.js"
import { joinBytes } from "./hmac.js"
import { tooLarge } from "./readBody.js"
import type { Message } from "./received.js"
import type { Source } from "./resolveSources.js"
import { tidyJson, tidyText } from "./tidy.js"

/** The longest id and type, in characters. */
const longestName = 255

function readName(value: unknown): string {
  const text = typeof value === "string" || typeof value === "number" ? tidyText(String(value)) : ""
  if (text === "" || text.length > longestName) {
    throw new SourceError("INVALID_BODY")
  }
  return text
}

/** What to save, or `null` when the app doesn't want this type. */
export function toMessage(
  { events, maxBodySize }: Source,
  { id, type, payload = null, headers = {} }: SourceMessage
): Message | null {
  const message = {
    externalId: readName(id),
    type: readName(type),
    payload: tidyJson(payload),
    headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, tidyText(value)]))
  }
  if (events && !events.includes(message.type)) {
    return null
  }
  // Some JSON grows when it's written again: 1e20 becomes 21 digits.
  if (joinBytes([JSON.stringify(message.payload)]).length > maxBodySize) {
    throw tooLarge()
  }
  return message
}
