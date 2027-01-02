import { createRepository, queryClientFor } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { Domain, DomainList, DomainsFeature } from "./feature"

export type { Domain, DomainList } from "./feature"
export type { AddDomainInput } from "./options"
export type { CertificateStatus, DnsRecord, RecordPurpose } from "./provider"
export type { CheckedRecord, DomainKind, DomainStatus } from "./schema"

const date = (value: string | null) => (value === null ? null : new Date(value))

export function domainFromJson(domain: Serialized<Domain>): Domain {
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

export function domainList(data: Serialized<DomainList> | undefined) {
  return data ? { ...data, domains: data.domains.map(domainFromJson) } : null
}

const changesDomain = { invalidates: [["domains"]], commit: put }
const removesDomain = { invalidates: [["domains"]], commit: drop, ignoreMissing: true } as const

function change(client: object, update: (domains: Serialized<Domain>[]) => Serialized<Domain>[]) {
  queryClientFor(client).setQueryData<Serialized<DomainList>>(["domains", "list", undefined], (list) =>
    list ? { ...list, domains: update(list.domains) } : undefined
  )
}
type DomainResult = { domain: Serialized<Domain> }
function put(client: object, _input: object, { domain }: DomainResult) {
  change(client, (domains) => {
    const others = domains.map((existing) =>
      domain.primary && existing.id !== domain.id ? { ...existing, primary: false } : existing
    )
    return others.some((item) => item.id === domain.id)
      ? others.map((item) => (item.id === domain.id ? domain : item))
      : [...others, domain]
  })
}
function drop(client: object, { domainId }: { domainId: string }) {
  change(client, (domains) => domains.filter((domain) => domain.id !== domainId))
}

export function createDomainsRepository<App = BetterApp>() {
  return createRepository<DomainsFeature, App>({ feature: "domains" }).endpoints((build) => ({
    listDomains: build.query("list"),
    domain: build.query("get"),
    addDomain: build.mutation("add", changesDomain),
    checkDomain: build.mutation("check", changesDomain),
    setPrimaryDomain: build.mutation("setPrimary", changesDomain),
    removeDomain: build.mutation("remove", removesDomain)
  }))
}
