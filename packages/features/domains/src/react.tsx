import { createHooks, type Repository, usePendingWrites } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import { useMemo } from "react"
import { domainList, type Domain } from "./query"
import { createDomainsRepository as defineRepository } from "./query"

const views = { useDomains }

export type DomainsRepository<App = BetterApp> = Repository<ReturnType<typeof defineRepository<App>>["endpoints"]> & {
  views: typeof views
}

/** Bind once at module scope with the server app's type to narrow the available inputs. */
export function createDomainsRepository<App = BetterApp>(): DomainsRepository<App> {
  return createHooks(defineRepository<App>(), views)
}

export const domainsRepository: DomainsRepository = /* @__PURE__ */ createDomainsRepository()

export type {
  Domain,
  DomainList,
  NewDomain,
  DomainStatus,
  DomainKind,
  CertificateStatus,
  CheckedRecord,
  DnsRecord,
  RecordPurpose,
  AddDomainInput
} from "./query"
export type DomainCall = "check" | "remove" | "primary"
export type LoadState = "loading" | "ready" | "error"
function domainCalls(pending: readonly { action: unknown; input: unknown }[]) {
  const calls: Record<string, DomainCall> = {}
  for (const { action, input } of pending) {
    if (input && typeof input === "object" && "domainId" in input && typeof input.domainId === "string") {
      const kind = action === "remove" ? "remove" : "check"
      calls[input.domainId] = action === "setPrimary" ? "primary" : kind
    }
  }
  return calls
}

const none: Domain[] = []

/**
 * The organization's domains and the calls that change them, loaded on first use. `list` holds the settings a screen
 * needs, such as whether the viewer can manage domains and the zone for subdomains, once loaded.
 */
function useDomains() {
  const { data, error, isPending, refetch } = domainsRepository.useListDomains()
  const pending = usePendingWrites("domains")
  const list = useMemo(() => domainList(data), [data])
  const settled = error ? "error" : "ready"
  const state: LoadState = isPending ? "loading" : settled
  return {
    domains: list?.domains ?? none,
    list,
    state,
    error,
    calls: domainCalls(pending),
    async reload() {
      await refetch({ throwOnError: true, cancelRefetch: false })
    }
  }
}
