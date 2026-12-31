import type { Domain } from "@better-apps/domains/react"
import { differenceInMinutes, formatDistanceStrict } from "date-fns"

/** What to say under a domain's name. */
export function aboutDomain({ kind, status, primary, records, error }: Domain): string {
  // While records are missing, the table below says which.
  if (error && (status === "failed" || records.every(({ found }) => found))) {
    return error
  }
  if (status !== "active") {
    const numbers = ["these records", "this record", "these two records", "these three records", "these four records"]
    const what = numbers[records.length] ?? numbers[0]
    return `Add ${what} where you manage this domain’s DNS. We’ll keep checking for ${records.length === 1 ? "it" : "them"}.`
  }
  if (primary) {
    return "Your booking pages and short links use this address."
  }
  return kind === "subdomain"
    ? "Your free address. It keeps working next to your own domain."
    : "Links to it work too. Make it primary to use it on new ones."
}

/** Such as "2 minutes ago". The page's clock can be half a minute behind, which puts a new check in its future. */
const whenChecked = (at: Date, now: Date) =>
  differenceInMinutes(now, at) < 1 ? "just now" : formatDistanceStrict(at, now, { addSuffix: true })

/** Such as "Checked 2 minutes ago. Next check in 5 minutes." */
export function describeChecks({ lastCheckedAt, nextCheckAt }: Domain, now: Date): string {
  const last = lastCheckedAt ? `Checked ${whenChecked(lastCheckedAt, now)}.` : "Not checked yet."
  if (!nextCheckAt) {
    return last
  }
  const next = nextCheckAt > now ? formatDistanceStrict(nextCheckAt, now, { addSuffix: true }) : "any moment now"
  return `${last} Next check ${next}.`
}
