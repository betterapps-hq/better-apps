import { queryClientFor, forget } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient, Serialized } from "better-apps/client"
import type { Domain, DomainList } from "./feature"
import { createDomainsRepository } from "./query"

export type { Domain, DomainList } from "./feature"
export type { AddDomainInput } from "./options"
export type { CertificateStatus, DnsRecord, RecordPurpose } from "./provider"
export type { CheckedRecord, DomainKind, DomainStatus } from "./schema"

/** Where the list's load stands. */
export type LoadState = "idle" | "loading" | "ready" | "error"

/** What a domain is waiting on. */
export type DomainCall = "check" | "remove" | "primary"

export interface DomainsState {
  state: LoadState
  error: Error | null
  /** The organization's domains and settings, once loaded. */
  list: DomainList | null
  /** Calls still waiting for the server, by domain id. */
  calls: Readonly<Record<string, DomainCall>>
}

const empty: DomainsState = { state: "idle", error: null, list: null, calls: {} }

const date = (value: string | null) => (value === null ? null : new Date(value))

function fromJson(domain: Serialized<Domain>): Domain {
  return {
    ...domain,
    records: domain.records.map((record) => ({ ...record })),
    createdAt: new Date(domain.createdAt),
    lastCheckedAt: date(domain.lastCheckedAt),
    nextCheckAt: date(domain.nextCheckAt),
    verifiedAt: date(domain.verifiedAt)
  }
}

/** What the browser can add: a subdomain label, or a custom hostname. */
export type NewDomain = { kind: "subdomain"; label: string } | { kind: "custom"; hostname: string }

const endpoints = createDomainsRepository().endpoints

const clients = new WeakMap<object, DomainsClient>()
export function createDomainsClient<App = BetterApp>(client: BetterAppsClient<App>): DomainsClient {
  let domains = clients.get(queryClientFor(client))
  if (!domains) {
    domains = createDomainsClientFor(client)
    clients.set(queryClientFor(client), domains)
  }
  return domains
}

function createDomainsClientFor(client: object): DomainsClient {
  const cache = queryClientFor(client)
  const listOptions = endpoints.listDomains.options(client, undefined)

  function current(): DomainsState {
    const entry = cache.getQueryState<Serialized<DomainList>>(listOptions.queryKey)
    if (!entry) {
      return empty
    }
    const pending = cache.getMutationCache().findAll({ mutationKey: ["domains"], status: "pending" })
    return {
      state: entry.status === "pending" ? "loading" : domainStatus(entry.error),
      error: entry.error,
      list: domainList(entry.data),
      calls: domainCalls(
        pending.map(({ options, state }) => ({ action: options.mutationKey?.[1], input: state.variables }))
      )
    }
  }
  return {
    current,
    async load() {
      try {
        await cache.query({ ...listOptions, staleTime: 0 })
      } catch (error) {
        if (cache.getQueryState(listOptions.queryKey)?.status === "error") {
          throw error
        }
      }
    },
    async add(input: NewDomain) {
      return fromJson((await endpoints.addDomain.run(client, input)).domain)
    },
    async check(domainId: string) {
      return fromJson((await endpoints.checkDomain.run(client, { domainId })).domain)
    },
    remove: (domainId: string) => endpoints.removeDomain.run(client, { domainId }),
    async setPrimary(domainId: string, primary = true) {
      return fromJson((await endpoints.setPrimaryDomain.run(client, { domainId, primary })).domain)
    },
    reset() {
      forget(client, "domains")
      cache.removeQueries({ queryKey: ["domains"], type: "inactive" })
    }
  }
}
export function domainStatus(error: Error | null) {
  return error ? ("error" as const) : ("ready" as const)
}
export function domainCalls(pending: readonly { action: unknown; input: unknown }[]) {
  const calls: Record<string, DomainCall> = {}
  for (const { action, input } of pending) {
    if (input && typeof input === "object" && "domainId" in input && typeof input.domainId === "string") {
      const kind = action === "remove" ? "remove" : "check"
      calls[input.domainId] = action === "setPrimary" ? "primary" : kind
    }
  }
  return calls
}
export function domainList(data: Serialized<DomainList> | undefined) {
  return data ? { ...data, domains: data.domains.map(fromJson) } : null
}
export interface DomainsClient {
  current(): DomainsState
  /** Loads the organization's domains and settings. Loads asked for while one is under way share it. */
  load(): Promise<void>
  /** Adds a domain and shows it last. */
  add(input: NewDomain): Promise<Domain>
  /** Checks a domain's records now and shows what the check found. */
  check(domainId: string): Promise<Domain>
  /** Removes a domain. It's also done when the domain was gone already. */
  remove(domainId: string): Promise<void>
  /** Makes a domain the primary one. With `false`, it stops being that and the organization has none. */
  setPrimary(domainId: string, primary?: boolean): Promise<Domain>
  /** Empties the store and drops answers still on their way, such as when someone else signs in. */
  reset(): void
}
