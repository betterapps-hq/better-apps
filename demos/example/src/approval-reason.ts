/**
 * Why someone asked for changes to an invoice, or rejected it, is a comment that only the team sees. This is what the
 * server that posts it and the page that shows it agree on.
 */

/** The answers that need a reason. */
export type ReasonedDecision = "changes" | "reject"

export const isReasoned = (decision: unknown): decision is ReasonedDecision =>
  decision === "changes" || decision === "reject"

const digits = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

/**
 * The id of the thread for an answer's reason, and of its first comment: the answer's own UUID, written as the ULIDs
 * comments use. The same answer always gives the same id, so its reason is never posted twice.
 */
export function reasonIdOf(responseId: string): string {
  let rest = BigInt(`0x${responseId.replaceAll("-", "")}`)
  let id = ""
  for (let index = 0; index < 26; index += 1) {
    id = digits.charAt(Number(rest % 32n)) + id
    rest /= 32n
  }
  return id
}
