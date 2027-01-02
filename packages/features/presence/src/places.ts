import { fits, limits } from "./limits.js"
import type { CursorPlace, JsonObject, Place } from "./protocol.js"

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export function isPlace(value: unknown): value is Place {
  return (
    isObject(value) &&
    typeof value.kind === "string" &&
    value.kind.length <= 64 &&
    isObject(value.value) &&
    Object.keys(value).length === 2 &&
    fits(JSON.stringify(value), limits.placeBytes)
  )
}

export function isCursor(value: unknown): value is CursorPlace {
  if (!isObject(value)) {
    return false
  }
  const { at, since, ...place } = value
  return Number.isFinite(at) && Number.isFinite(since) && isPlace(place)
}
