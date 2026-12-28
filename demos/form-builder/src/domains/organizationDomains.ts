import type { Domain } from "@better-apps/domains/react"

/** An organization's domains, its own before the free one. */
export const ownFirst = (domains: readonly Domain[]): Domain[] =>
  domains.toSorted((one, other) => Number(other.kind === "custom") - Number(one.kind === "custom"))

/** The domain an organization's forms are on: the one it chose, or else any that works. */
export const usedDomain = (domains: readonly Domain[]): Domain | undefined => {
  const working = domains.filter(({ status }) => status === "active")
  return working.find(({ primary }) => primary) ?? working[0]
}
