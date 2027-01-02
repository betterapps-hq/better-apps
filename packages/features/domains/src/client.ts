// The framework-free browser half of domains: a store of the organization's domains that any framework binds to, for
// a settings screen. It imports no server code.
import type { BetterApp } from "better-apps"
import {
  createStore,
  refusalStatus,
  untilRemoved,
  type BetterAppsClient,
  type Serialized,
  type Store
} from "better-apps/client"
import type { Domain, DomainList } from "./feature.js"

export type { Domain, DomainList } from "./feature.js"
export type { AddDomainInput } from "./options.js"
export type { CertificateStatus, DnsRecord, RecordPurpose } from "./provider.js"
export type { CheckedRecord, DomainKind, DomainStatus } from "./schema.js"

/** Where the list's load stands. */
export type LoadState = "idle" | "loading" | "ready" | "error"

/** What a domain is waiting on. */
export type DomainCall = "check" | "remove" | "primary"

/** Everything the store holds. */
export interface DomainsState {
  state: LoadState
  error: Error | null
  /** The organization's domains and settings, once loaded. */
  list: DomainList | null
  /** Calls still waiting for the server, by domain id. */
  calls: Readonly<Record<string, DomainCall>>
}

const empty: DomainsState = { state: "idle", error: null, list: null, calls: {} }

/** What a call about one domain answers. */
type Answer = { domain: Serialized<Domain> }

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

type Call = (feature: string, action: string, input?: unknown) => Promise<unknown>

const clients = new WeakMap<object, DomainsClient>()

/**
 * Creates the domains store for a Better Apps client. Each Better Apps client has one store, so calling this again
 * with the same client, as `useDomains` does, returns the store already made. When someone else signs in without a
 * page load, call `reset()`.
 */
export function createDomainsClient<App = BetterApp>(client: BetterAppsClient<App>): DomainsClient {
  let domains = clients.get(client)
  if (!domains) {
    domains = createDomainsClientFor((client as BetterAppsClient).$call)
    clients.set(client, domains)
  }
  return domains
}

function createDomainsClientFor(call: Call): DomainsClient {
  const store: Store<DomainsState> = createStore(empty)
  // Bumped by `reset`, so answers to calls made for the previous person are dropped.
  let generation = 0
  let loading: Promise<void> | null = null

  // Replay successful edits over the server snapshot, including edits made during the first load.
  type Edit = (domains: Domain[]) => Domain[]
  let edits: Edit[] | undefined
  function change(edit: Edit) {
    edits?.push(edit)
    store.setState((state) =>
      state.list ? { ...state, list: { ...state.list, domains: edit(state.list.domains) } } : state
    )
  }

  async function loadList(): Promise<void> {
    const started = generation
    const pending: Edit[] = []
    edits = pending
    store.setState((state) => ({ ...state, state: "loading", error: null }))
    try {
      const list = (await call("domains", "list")) as Serialized<DomainList>
      if (started === generation) {
        store.setState((state) => ({
          ...state,
          state: "ready",
          list: { ...list, domains: pending.reduce((rows, edit) => edit(rows), list.domains.map(fromJson)) }
        }))
      }
    } catch (caught) {
      if (started === generation) {
        store.setState((state) => ({
          ...state,
          state: "error",
          error: caught as Error,
          list: refusalStatus(caught) ? null : state.list
        }))
      }
      throw caught
    }
  }

  const setCall = (domainId: string, kind: DomainCall | null) =>
    store.setState((state) => {
      const calls = { ...state.calls }
      if (kind) {
        calls[domainId] = kind
      } else {
        delete calls[domainId]
      }
      return { ...state, calls }
    })

  /** Puts a domain the server returned in the list, in its place or last, and keeps one primary domain. */
  const put = (domain: Domain) =>
    change((domains) => {
      const others = domains.map((existing) =>
        domain.primary && existing.id !== domain.id ? { ...existing, primary: false } : existing
      )
      const index = others.findIndex((existing) => existing.id === domain.id)
      return index === -1 ? [...others, domain] : others.map((existing, at) => (at === index ? domain : existing))
    })

  /** Runs a call for one domain, marking it busy meanwhile. Answers for a previous person are dropped. */
  async function withCall<Result>(
    domainId: string,
    kind: DomainCall,
    run: () => Promise<Result>,
    apply: (result: Result) => void
  ) {
    const started = generation
    setCall(domainId, kind)
    try {
      const result = await run()
      if (started === generation) {
        apply(result)
      }
      return result
    } finally {
      if (started === generation) {
        setCall(domainId, null)
      }
    }
  }

  return {
    store,
    load(): Promise<void> {
      const started = generation
      loading ??= loadList().finally(() => {
        if (started === generation) {
          loading = null
          edits = undefined
        }
      })
      return loading
    },
    async add(input: NewDomain): Promise<Domain> {
      const started = generation
      const fields =
        input.kind === "subdomain"
          ? { kind: input.kind, label: input.label }
          : { kind: input.kind, hostname: input.hostname }
      const { domain: added } = (await call("domains", "add", fields)) as Answer
      const domain = fromJson(added)
      if (started === generation) {
        put(domain)
      }
      return domain
    },
    check(domainId: string): Promise<Domain> {
      return withCall(
        domainId,
        "check",
        async () => fromJson(((await call("domains", "check", { domainId })) as Answer).domain),
        put
      )
    },
    remove(domainId: string): Promise<void> {
      return withCall(
        domainId,
        "remove",
        () => untilRemoved(call("domains", "remove", { domainId })),
        () => change((domains) => domains.filter((domain) => domain.id !== domainId))
      )
    },
    setPrimary(domainId: string, primary = true): Promise<Domain> {
      return withCall(
        domainId,
        "primary",
        async () => fromJson(((await call("domains", "setPrimary", { domainId, primary })) as Answer).domain),
        put
      )
    },
    reset(): void {
      generation++
      edits = undefined
      loading = null
      store.setState(empty)
    }
  }
}

/** The domains store and the calls that keep it up to date. */
export interface DomainsClient {
  store: Store<DomainsState>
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
