import { joinNames } from "../lib/words"
import type { CopyTrouble } from "../server/copies.server"
import { everyForm } from "./webhookSettings"

/** An amount, such as "3", or "100+" when there are more than were counted. */
export const withMore = (amount: number, hasMore: boolean) => `${amount.toLocaleString("en-US")}${hasMore ? "+" : ""}`

/** How many copies are missing at some apps, such as "3", or "1,000+" when they weren't all counted. */
export function countMissing(troubles: readonly Pick<CopyTrouble, "missing" | "hasMore">[]): {
  amount: number
  words: string
} {
  const amount = troubles.reduce((sum, { missing }) => sum + missing.length, 0)
  const hasMore = troubles.some((trouble) => trouble.hasMore)
  return { amount, words: withMore(amount, hasMore) }
}

/** What follows how many there are, such as "1 hasn’t", or "1+ haven’t" when there can be more. */
export const hasOrHave = (words: string) => (words === "1" ? "hasn’t" : "haven’t")

/** Such as "1 hasn’t arrived" or "6 haven’t arrived". */
export const notArrived = (words: string) => `${words} ${hasOrHave(words)} arrived`

/** Such as "Copies to Volunteer list have stopped", or else "1 copy hasn’t arrived". */
export function describeTroubles(troubles: readonly CopyTrouble[]): string {
  const off = troubles.filter(({ isOff }) => isOff)
  if (off.length > 0) {
    return `Copies to ${joinNames(off.map(({ name }) => name))} have stopped`
  }
  const { words } = countMissing(troubles)
  return `${words} ${words === "1" ? "copy" : "copies"} ${hasOrHave(words)} arrived`
}

/** What's wrong with the copies of one form, out of every app's troubles. */
export function troublesOf(troubles: readonly CopyTrouble[], formId: string): CopyTrouble[] {
  return troubles
    .filter(({ form }) => form === formId || form === everyForm)
    .map((trouble) => ({ ...trouble, missing: trouble.missing.filter((copy) => copy.formId === formId) }))
    .filter(({ isOff, missing }) => isOff || missing.length > 0)
}
