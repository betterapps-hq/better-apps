// What's kept of a receiver's answer.
import { secondMs } from "./times.js"

/** The most that's read of an answer, in bytes. */
export const longestAnswer = 1024

/** The start of an answer as text, without what a database can't store and half a character at the end. */
export const readText = (bytes: Uint8Array): string =>
  new TextDecoder().decode(bytes.subarray(0, longestAnswer), { stream: true }).replaceAll("\0", "")

/** A `Retry-After` header in seconds, from a number or a date, or `null` when it says nothing about later. */
export function readRetryAfter(header: string | null | undefined): number | null {
  const text = header?.trim() ?? ""
  const seconds = /^\d+$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - Date.now()) / secondMs)
  return seconds > 0 ? seconds : null
}
