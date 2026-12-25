import type { Domain } from "@better-apps/domains/react"
import { count } from "../lib/words"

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

function minutesBetween(from: Date, to: Date): string {
  const minutes = Math.max(1, Math.round((to.getTime() - from.getTime()) / 60_000))
  if (minutes < 60) {
    return count(minutes, "minute")
  }
  return minutes < 60 * 48 ? count(Math.round(minutes / 60), "hour") : count(Math.round(minutes / 1440), "day")
}

/** Such as "Checked 2 minutes ago. Next check in 5 minutes." */
export function describeChecks({ lastCheckedAt, nextCheckAt }: Domain, now: Date): string {
  const last = lastCheckedAt ? `Checked ${minutesBetween(lastCheckedAt, now)} ago.` : "Not checked yet."
  if (!nextCheckAt) {
    return last
  }
  return `${last} Next check ${nextCheckAt > now ? `in ${minutesBetween(now, nextCheckAt)}` : "any moment now"}.`
}
