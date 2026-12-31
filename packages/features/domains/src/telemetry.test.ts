import { recordTelemetry } from "@better-apps/testing/telemetry"
import { eventModel } from "better-apps"
import { expect, it } from "vite-plus/test"
import { setup } from "../test/app.js"
import { HostnameProviderError } from "./index.js"
import { domainModel } from "./schema.js"

const hostname = "links.acme.com"

async function open() {
  const { telemetry, spans } = recordTelemetry()
  const t = setup({}, {}, { telemetry })
  const { domain } = await t.api.add({ kind: "custom", hostname }, t.as("ada"))
  /** What was asked of services outside the app since the last time, with how often. */
  const outside = () => {
    const counts: Record<string, number> = {}
    for (const { name, isFailed, attributes } of spans.splice(0)) {
      if (/^domains\.(?:provider|dns)\./.test(name)) {
        const how = isFailed ? `${name} ${attributes["error.type"]}` : name
        counts[how] = (counts[how] ?? 0) + 1
      }
    }
    return counts
  }
  return { t, spans, domain, outside }
}

it("records each request to the provider and each DNS lookup once", async () => {
  const { t, domain, outside } = await open()
  expect(outside()).toEqual({})

  t.prove(domain)
  t.route(hostname)
  const lookups: string[] = []
  const { resolve } = t.provider.dns
  t.provider.dns.resolve = async (name, type) => {
    lookups.push(name)
    return resolve(name, type)
  }
  await t.api.check({ domainId: domain.id }, t.as("ada"))
  expect(lookups.length).toBeGreaterThan(0)
  expect(outside()).toEqual({ "domains.provider.create": 1, "domains.dns.resolve": lookups.length })

  await t.api.remove({ domainId: domain.id }, t.as("ada"))
  expect(outside()).toEqual({ "domains.provider.remove": 1 })
})

it("records those of a scheduled check", async () => {
  const { t, domain, outside } = await open()
  t.prove(domain)
  t.route(hostname)
  await t.app.db.updateMany({
    model: domainModel,
    where: [{ field: "id", value: domain.id }],
    update: { nextCheckAt: new Date(Date.now() - 1000) }
  })
  await t.app.db.updateMany({
    model: eventModel,
    where: [{ field: "type", value: "check.scheduled" }],
    update: { availableAt: new Date(Date.now() - 1000) }
  })
  await t.app.deliverEvents()
  expect(outside()).toMatchObject({ "domains.provider.create": 1, "domains.dns.resolve": expect.any(Number) as number })
})

it("says when a lookup failed, though the check goes on without it", async () => {
  const { t, domain, outside } = await open()
  t.provider.dns.resolve = async () => {
    throw new TypeError(`Can't look up ${hostname}.`)
  }
  await t.api.check({ domainId: domain.id }, t.as("ada"))
  const counts = outside()
  expect(Object.keys(counts)).toEqual(["domains.dns.resolve TypeError"])
})

it("says when the provider failed", async () => {
  const { t, domain, outside } = await open()
  t.prove(domain)
  t.provider.failNext("create", new HostnameProviderError("UNAVAILABLE", `Can't reach ${hostname}.`))
  await expect(t.api.check({ domainId: domain.id }, t.as("ada"))).rejects.toMatchObject({ code: "PROVIDER_ERROR" })
  expect(outside()).toMatchObject({ "domains.provider.create UNAVAILABLE": 1 })
})

it("never says which hostname it was, or whose", async () => {
  const { t, spans, domain } = await open()
  t.prove(domain)
  t.route(hostname)
  await t.api.check({ domainId: domain.id }, t.as("ada"))
  const everything = JSON.stringify(spans)
  expect(everything).toContain("domains.dns.resolve")
  for (const secret of [domain.id, "acme", "yourapp.com", "ada", "Lovelace"]) {
    expect(everything).not.toContain(secret)
  }
})
