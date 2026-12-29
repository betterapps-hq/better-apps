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

/** How many copies are missing, and whether there can be more. */
export interface MissingCount {
  missingCount: number
  hasMoreMissing: boolean
}

/**
 * How many copies an app misses when only some of what it doesn't have was `read`, and `missing` of those are. The rest
 * is only counted. While the app takes what it gets, what waits there can just be on its way, so nobody knows about that.
 */
export function countAllMissing(app: CopyApp, read: readonly Copy[], missing: number): MissingCount {
  // The app's own counts leave tests out.
  const countUnread = (status: Copy["status"], all: number) =>
    Math.max(all - read.filter((copy) => copy.status === status && !copy.event.isTest).length, 0)
  const failed = countUnread("failed", app.failedCount)
  const waiting = countUnread("pending", app.pendingCount)
  const isTaking = app.status === "enabled" && app.failingSince === null
  return { missingCount: missing + failed + (isTaking ? 0 : waiting), hasMoreMissing: isTaking && waiting > 0 }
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

/** What happened to a form, for the line under its name. */
const whatHappened: Record<string, string> = {
  "form.published": "Published",
  "form.closed": "Closed",
  "form.deleted": "Deleted"
}

/** What a copy is about: the answer and its form. Each is `null` once it's deleted, and `undefined` while it isn't known. */
export interface CopySubjects {
  answer: CopyNote | null | undefined
  form: CopyNote | null | undefined
}

/**
 * What a copy is called, and what it's of. An app for all forms gets answers to different ones, so there it also says
 * which.
 */
export function describeCopy(
  { event }: Copy,
  { answer, form }: CopySubjects,
  isForAll = false
): { title: string; about: string } {
  if (event.isTest) {
    return { title: "Our test", about: "An example, not an answer" }
  }
  const happened = whatHappened[event.type]
  if (happened) {
    return { title: form?.name ?? (isForAll ? "A form" : "The form"), about: happened }
  }
  const where = isForAll && form ? `“${form.name}”` : null
  if (!answer) {
    // Nothing else is kept of one that's deleted.
    const isDeleted = event.type === "response.deleted"
    return { title: "An answer", about: isDeleted ? `Deleted${where ? ` from ${where}` : ""}` : "" }
  }
  const isChanged = event.type === "response.updated"
  const about = `Answer ${answer.number}${isChanged ? ", changed" : ""}`
  return { title: answer.name, about: where ? `${about}${isChanged ? "," : ""} in ${where}` : about }
}

/** Such as "6th". */
export function ordinal(number: number): string {
  const ending = { one: "st", two: "nd", few: "rd" } as Partial<Record<Intl.LDMLPluralRule, string>>
  return `${number}${ending[new Intl.PluralRules("en-US", { type: "ordinal" }).select(number)] ?? "th"}`
}
