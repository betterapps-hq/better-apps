import { createHooks, type Repository, useBetterApps, usePendingWrites } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient } from "better-apps/client"
import { useMemo } from "react"
import { domainList, domainStatus, domainCalls, createDomainsClient, type Domain, type DomainsClient } from "./client"
import { createDomainsRepository as defineRepository } from "./query"

export type DomainsRepository<App = BetterApp> = Repository<ReturnType<typeof defineRepository<App>>["endpoints"]>

/** Bind once at module scope with the server app's type to narrow the available inputs. */
export function createDomainsRepository<App = BetterApp>(): DomainsRepository<App> {
  return createHooks(defineRepository<App>())
}

export const domainsRepository: DomainsRepository = /* @__PURE__ */ createDomainsRepository()

export * from "./client"

/** The domains client for the nearest `BetterAppsProvider`. */
export function useDomainsClient<App = BetterApp>(): DomainsClient {
  return createDomainsClient(useBetterApps<BetterAppsClient<App>>())
}

const none: Domain[] = []

/**
 * The organization's domains and the calls that change them, loaded on first use. `list` holds the settings a screen
 * needs, such as whether the viewer can manage domains and the zone for subdomains, once loaded.
 */
export function useDomains() {
  const client = useDomainsClient()
  const { data, error, isPending } = domainsRepository.useListDomains()
  const pending = usePendingWrites("domains")
  const list = useMemo(() => domainList(data), [data])
  const state: import("./client").LoadState = isPending ? "loading" : domainStatus(error)
  return {
    domains: list?.domains ?? none,
    list,
    state,
    error,
    calls: domainCalls(pending),
    reload: client.load,
    add: client.add,
    check: client.check,
    remove: client.remove,
    setPrimary: client.setPrimary
  }
}
