// Reading what pages send. Browsers send it, so nothing is trusted: a field that isn't right is left out, and the rest
// of the message still counts.
import { BetterAppsError, type InputIssue, type StandardSchemaV1 } from "better-apps"
import { fits, limits, sizeProblem, typingPlace } from "./limits.js"
import type { CursorPlace, JsonObject, PageMessage, Place } from "./protocol.js"

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function isPlace(value: unknown): value is Place {
  return (
    isObject(value) &&
    typeof value.kind === "string" &&
    value.kind.length <= 64 &&
    isObject(value.value) &&
    Object.keys(value).length === 2 &&
    fits(JSON.stringify(value), limits.placeBytes)
  )
}

function isCursor(value: unknown): value is CursorPlace {
  if (!isObject(value)) {
    return false
  }
  const { at, since, ...place } = value
  return Number.isFinite(at) && Number.isFinite(since) && isPlace(place)
}

/** A page's message, or `null` when it isn't one. */
export function readPageMessage(data: string): PageMessage | null {
  if (!fits(data, limits.messageBytes)) {
    return null
  }
  let sent: unknown
  try {
    sent = JSON.parse(data)
  } catch {
    return null
  }
  if (!isObject(sent)) {
    return null
  }
  const { status, used, metadata, cursor, selection, typing } = sent
  const message: PageMessage = {}
  if (status === "present" || status === "away") {
    message.status = status
  }
  if (used === true) {
    message.used = true
  }
  if (isObject(metadata) && Number.isSafeInteger(metadata.seq) && isObject(metadata.value)) {
    message.metadata = { seq: metadata.seq as number, value: metadata.value }
  }
  if (cursor === null || isCursor(cursor)) {
    message.cursor = cursor
  }
  if (selection === null || isPlace(selection)) {
    message.selection = selection
  }
  if (typing === null || typeof typing === "string") {
    message.typing = typing === null ? null : typingPlace(typing)
  }
  return message
}

/** A checked value, or why it was refused. */
export type Checked = { value: JsonObject } | { message: string; issues?: InputIssue[] }

/**
 * Checks a page's own values against the record type's schema, and returns what the schema makes of them. It throws when
 * the schema itself fails.
 */
export function checkMetadata(schema: StandardSchemaV1, sent: JsonObject): Checked {
  const problem = sizeProblem(JSON.stringify(sent))
  if (problem) {
    return { message: problem }
  }
  const result = schema["~standard"].validate(sent)
  if (result instanceof Promise) {
    throw new Error("A presence `metadata` schema can't be async.")
  }
  if (result.issues) {
    // A few are enough to say what's wrong, and a schema can list one for every item in a long list.
    const { issues = [] } = new BetterAppsError("INVALID_INPUT", "", { issues: result.issues.slice(0, 5) })
    return { message: "Those values don't fit what the app shares about a person.", issues }
  }
  const json = JSON.stringify(result.value) ?? "null"
  const value: unknown = JSON.parse(json)
  if (!isObject(value)) {
    throw new Error("A presence `metadata` schema must be for an object.")
  }
  const grown = sizeProblem(json)
  return grown ? { message: grown } : { value }
}
