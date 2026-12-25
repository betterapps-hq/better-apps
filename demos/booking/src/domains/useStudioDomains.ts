import { useDomains } from "@better-apps/domains/react"

/** The organization's domains, and what changes them. */
export const useStudioDomains = useDomains

export type StudioDomains = ReturnType<typeof useDomains>
