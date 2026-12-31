import type { Domain } from "@better-apps/domains/react"
import { count } from "../lib/words"

/** What a domain is for, under its name. */
export function aboutDomain(
  { kind, status, error }: Domain,
  { isUsed, forms }: { isUsed: boolean; forms: number }
): string {
  if (status !== "active") {
    return status === "failed" && error ? error : "Your own. It needs its DNS records first."
  }
  const start = kind === "custom" ? "Your own." : "Free with Better Forms."
  if (!isUsed) {
    return `${start} It keeps working too.`
  }
  if (forms === 0) {
    return `${start} Your forms will use it.`
  }
  return `${start} ${forms === 1 ? "Your form uses it." : `All ${count(forms, "form")} use it.`}`
}

/** Such as "these two records". */
export const recordCount = (records: number): string => {
  const words = ["these records", "this record", "these two records", "these three records", "these four records"]
  return words[records] ?? words[0]!
}
