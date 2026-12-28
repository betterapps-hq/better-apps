import type { Config } from "./config.js"
import { refuseInput, WebhooksError } from "./errors.js"
import { isJson, toJson } from "./json.js"

/** The most JSON that an app can keep with a destination, in bytes. */
export const largestMetadata = 4 * 1024

/** What an app keeps with a destination, checked by its own schema, also when a call leaves it out. */
export async function checkMetadata(
  schema: Config["metadata"],
  value: unknown
): Promise<Record<string, unknown> | null> {
  if (!schema) {
    return value === undefined || value === null
      ? null
      : refuseInput("This app keeps no `metadata` with a destination.", ["metadata"])
  }
  const result = await schema["~standard"].validate(value === undefined ? {} : value)
  if (result.issues) {
    const issues = result.issues.map(({ message, path = [] }) => ({
      message,
      path: ["metadata", ...path.map((part) => (typeof part === "object" ? part.key : part)).map(toKey)]
    }))
    throw new WebhooksError("INVALID_INPUT", "The `metadata` isn't valid.", { issues })
  }
  if (!isJson(result.value)) {
    throw new Error("The webhooks `metadata` schema has to return JSON. Check a date with `z.iso.datetime()`.")
  }
  if (new TextEncoder().encode(JSON.stringify(result.value)).length > largestMetadata) {
    return refuseInput("The `metadata` can be up to 4 KB.", ["metadata"])
  }
  return toJson(result.value) as Record<string, unknown>
}

const toKey = (key: PropertyKey): string | number => (typeof key === "number" ? key : String(key))
