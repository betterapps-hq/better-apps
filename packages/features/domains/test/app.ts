// A test app with domains for two organizations, Acme and Globex, on the local provider. A `feed` feature records
// every domains event it's delivered, and what it hears of those that say which organization they're about.
import { createTestApp } from "@better-apps/testing"
import type { TestUser } from "@better-apps/testing/identity"
import {
  defineFeature,
  eventModel,
  type BetterAppsEvent,
  type EventHandler,
  type OrgEvent,
  type Telemetry
} from "better-apps"
import {
  domainEvents,
  domains,
  localHostnames,
  type Domain,
  type DomainsOptions,
  type LocalHostnamesOptions
} from "../src/index.js"

export const users = [
  { id: "ada", name: "Ada Lovelace", orgId: "acme", roles: ["owner"] },
  { id: "bob", name: "Bob Babbage", orgId: "acme", roles: [] },
  { id: "gus", name: "Gus Globex", orgId: "globex", roles: ["admin"] }
] as const satisfies readonly TestUser[]

export type UserId = (typeof users)[number]["id"]

/** Creates the app. `extra` changes the domains options, and `local` the local provider's. */
export function setup(
  extra: Partial<DomainsOptions> = {},
  local: LocalHostnamesOptions = {},
  { telemetry }: { telemetry?: Telemetry } = {}
) {
  const provider = localHostnames({ target: "customers.yourapp.com", ...local })
  const delivered: BetterAppsEvent[] = []
  const heard: (OrgEvent & { isRestricted: boolean })[] = []
  const record: EventHandler = (event) => void delivered.push(event)
  const feed = defineFeature({
    id: "feed",
    on: {
      domains: Object.fromEntries(
        Object.keys(domainEvents)
          .filter((type) => type !== "check.scheduled")
          .map((type) => [type, record])
      )
    },
    onAny: {
      wants: async (events) => events.map(() => true),
      handle: (event) => void heard.push(event)
    }
  })
  const feature = domains({
    subdomains: { zone: "yourapp.com" },
    custom: { provider },
    dns: provider.dns,
    ...extra
  })
  const { app, database, identity } = createTestApp({ features: [feature, feed], users, telemetry })
  const as = (userId: UserId) => ({ actor: identity.actor(userId) })
  const send = (method: string, path: string, body?: unknown, userId?: UserId) =>
    app.handler(
      new Request(`https://app.test/api/apps/domains${path}`, {
        method,
        headers: { "content-type": "application/json", ...(userId ? identity.headers(userId) : {}) },
        body: body === undefined ? null : JSON.stringify(body)
      })
    )
  const events = (type?: string) => delivered.filter((event) => type === undefined || event.type === type)
  /** The outbox's scheduled checks, with when each is due. */
  const scheduled = async () => {
    const rows = await app.db.findMany<{ data: { domainId: string; token: string }; availableAt: Date }>({
      model: eventModel,
      where: [{ field: "type", value: "check.scheduled" }],
      sortBy: { field: "availableAt", direction: "asc" }
    })
    return rows.map(({ data, availableAt }) => ({ ...data, dueAt: availableAt }))
  }
  const recordOf = (domain: Domain, purpose: string) => {
    const found = domain.records.find((entry) => entry.purpose === purpose)
    if (!found) {
      throw new Error(`${domain.hostname} asks for no ${purpose} record.`)
    }
    return found
  }
  /** Adds a domain's ownership TXT record to the DNS, as its owner would. */
  const prove = (domain: Domain) => {
    const { name, value } = recordOf(domain, "ownership")
    provider.dns.publish(name, "TXT", value)
  }
  /** Points a hostname at the provider's target. */
  const route = (hostname: string) => provider.dns.publish(hostname, "CNAME", provider.target)
  return {
    app,
    feature,
    database,
    identity,
    provider,
    api: app.api.domains,
    as,
    send,
    events,
    heard,
    scheduled,
    recordOf,
    prove,
    route
  }
}
