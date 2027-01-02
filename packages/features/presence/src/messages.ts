// Reading what pages send. Browsers send it, so nothing is trusted: a field that isn't right is left out, and the rest
// of the message still counts.
import { BetterAppsError, type InputIssue, type StandardSchemaV1 } from "better-apps"
import { fits, limits, sizeProblem, typingPlace } from "./limits.js"
import { isCursor, isPlace, isObject } from "./places.js"
import type { CursorSignal, JsonObject, PageMessage } from "./protocol.js"

/** Only a data channel offer or answer, with its gathered ICE candidates. No media or extra fields. */
function isSignal(value: unknown): value is CursorSignal {
  if (!isObject(value) || Object.keys(value).length !== 3) {
    return false
  }
  const { key, type, sdp } = value
  return (
    typeof key === "string" &&
    /^[0-9a-f]{32}$/.test(key) &&
    (type === "offer" || type === "answer") &&
    typeof sdp === "string" &&
    fits(sdp, 8192) &&
    /^m=application /m.test(sdp) &&
    sdp.match(/^m=/gm)?.length === 1
  )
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
  const { status, used, metadata, cursor, selection, typing, signal } = sent
  const message: PageMessage = {}
  if (isSignal(signal)) {
    message.signal = signal
  }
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
