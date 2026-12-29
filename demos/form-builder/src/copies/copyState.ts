import { addDays, addMilliseconds, differenceInSeconds, isBefore, min } from "date-fns"
import type { CopyNote } from "../server/copies.server"
import type { Copy, CopyApp } from "./webhooks"
import { daysOfTrying } from "./webhookSettings"

/**
 * How a copy is: `waiting` for its turn, `sending` now, `missing` while it's tried again, `stopped` once it isn't, or
 * `arrived`.
 */
export type CopyState = "waiting" | "sending" | "missing" | "stopped" | "arrived"

/** How far ahead the next try of a copy is at least once it's being sent, for when this one comes to nothing. */
const takenSeconds = 10

/** `resumedAt` is when someone turned the app on, so what was refused before that waits for a new try. */
export function stateOf(
  app: CopyApp,
  { status, lastAttempt, nextAttemptTime }: Copy,
  resumedAt: Date | null = null
): CopyState {
  if (status === "delivered") {
    return "arrived"
  }
  if (status === "failed" || app.status !== "enabled") {
    return "stopped"
  }
  if (resumedAt && !(lastAttempt && isBefore(resumedAt, lastAttempt.startTime))) {
    const isTaken = nextAttemptTime !== null && differenceInSeconds(nextAttemptTime, resumedAt) > takenSeconds
    return isTaken ? "sending" : "waiting"
  }
  if (lastAttempt) {
    return "missing"
  }
  return app.failingSince === null ? "sending" : "waiting"
}

/** When something arrived, or was refused. */
export const endOf = ({ startTime, durationMs }: NonNullable<Copy["lastAttempt"]>): Date =>
  addMilliseconds(startTime, durationMs)

/** How long something is news. */
const newsSeconds = 60

/** Whether a copy that was late arrived a moment ago. */
export function isJustThere({ status, lastAttempt, createdAt }: Copy, now: Date): boolean {
  if (status !== "delivered" || !lastAttempt) {
    return false
  }
  const end = endOf(lastAttempt)
  return differenceInSeconds(now, end) < newsSeconds && differenceInSeconds(end, createdAt) >= newsSeconds
}

/** Until when a copy is tried again: for some days, or less when nothing arrived at its app before it was sent. */
export const triedUntil = ({ failingSince }: CopyApp, { createdAt }: Copy): Date =>
  addDays(min([createdAt, failingSince ?? createdAt]), daysOfTrying)

/** What happened to a form or an answer, for the line under a copy's name. */
const whatHappened: Record<string, string> = {
  "response.updated": "changed",
  "response.deleted": "deleted",
  "form.published": "Published",
  "form.closed": "Closed",
  "form.deleted": "Deleted"
}

/**
 * What a copy is called, and what it's of. `note` is `null` for a test, and `undefined` while it isn't known. An app for
 * all forms gets answers to different ones, so there it also says which.
 */
export function describeCopy(
  { event }: Copy,
  note: CopyNote | null | undefined,
  isForAll = false
): { title: string; about: string } {
  if (note === null) {
    return { title: "Our test", about: "An example, not an answer" }
  }
  const what = whatHappened[event.type]
  if (!note) {
    return { title: event.type.startsWith("form.") ? "The form" : "An answer", about: what ?? "" }
  }
  if (note.number === null) {
    return { title: note.title, about: what ?? "" }
  }
  const about = what ? `Answer ${note.number}, ${what}` : `Answer ${note.number}`
  if (!isForAll) {
    return { title: note.title, about }
  }
  const where = note.formName ? `“${note.formName}”` : "a deleted form"
  return { title: note.title, about: `${about}${what ? "," : ""} in ${where}` }
}

/** Such as "6th". */
export function ordinal(number: number): string {
  const ending = { one: "st", two: "nd", few: "rd" } as Partial<Record<Intl.LDMLPluralRule, string>>
  return `${number}${ending[new Intl.PluralRules("en-US", { type: "ordinal" }).select(number)] ?? "th"}`
}
