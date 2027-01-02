import { createRepository, actions, queryClientFor } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { Domain, DomainList, DomainsFeature } from "./feature"

const changed = () => [["domains"]]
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
  const { read, write, remove } = actions<DomainsFeature, App>("domains")
  return createRepository({
    feature: "domains",
    endpoints: {
      listDomains: read("list"),
      domain: read("get"),
      addDomain: write("add", changed, put),
      checkDomain: write("check", changed, put),
      setPrimaryDomain: write("setPrimary", changed, put),
      removeDomain: remove("remove", changed, drop)
    }
  })
}
