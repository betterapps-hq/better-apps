import { queryClientFor, reload } from "@better-apps/query"
import { BetterAppsClientError, type Serialized } from "better-apps/client"
import { expect, it, vi } from "vite-plus/test"
import { browser } from "../test/browser"
import { createDomainsRepository, domainFromJson, type DomainList } from "./query"
const repository = createDomainsRepository()
const { listDomains, addDomain, checkDomain, setPrimaryDomain, removeDomain } = repository.endpoints
function cached(client: object) {
  return queryClientFor(client).getQueryState<Serialized<DomainList>>(listDomains.key(undefined))
}

it("keeps organization settings and nullable dates across list loads", async () => {
  const { client, api, as, requests } = browser()
  await api.add({ kind: "subdomain", label: "acme" }, as("ada"))
  const [list] = await Promise.all([listDomains.run(client), listDomains.run(client)])
  expect(requests).toEqual(["GET /api/apps/domains"])
  expect(list).toMatchObject({ canManage: true, subdomainZone: "yourapp.com", customDomains: true, maxPerOrg: 10 })
  await reload(client, listDomains, undefined)
  expect(requests).toHaveLength(2)
})
it.each([401, 403, 503])("keeps the list only for temporary failures (%i)", async (status) => {
  const { client: original } = browser()
  const call = vi.fn<typeof original.$call>(original.$call)
  const client = { ...original, $call: call }
  await reload(client, listDomains, undefined)
  const list = cached(client)?.data
  expect(list?.domains).toEqual([])
  const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
  call.mockRejectedValueOnce(error)
  await expect(reload(client, listDomains, undefined)).rejects.toBe(error)
  expect(cached(client)).toMatchObject({ status: "error", error, data: status === 503 ? list : undefined })
})

it("keeps the settings screen mounted during a background refresh", async () => {
  const { client, hold } = browser()
  await reload(client, listDomains, undefined)
  const release = hold("GET")
  const refresh = reload(client, listDomains, undefined)
  try {
    expect(cached(client)?.status).toBe("success")
  } finally {
    release()
    await refresh
  }
})

it("finishes the first load with existing and newly added domains when a write overtakes it", async () => {
  const { api, as, client, hold } = browser()
  const { domain: existing } = await api.add({ kind: "subdomain", label: "acme" }, as("ada"))
  const release = hold("GET")
  const loading = reload(client, listDomains, undefined)
  const { domain: added } = await addDomain.run(client, { kind: "custom", hostname: "links.acme.com" })
  release()
  await loading
  expect(cached(client)?.status).toBe("success")
  expect(
    cached(client)
      ?.data?.domains.map((row) => row.id)
      .sort()
  ).toEqual([existing.id, added.id].sort())
})

it("reports a replacement load failure without rejecting the successful write", async () => {
  const { client: original } = browser()
  const error = new BetterAppsClientError("HTTP_ERROR", "", { status: 503 })
  const call = vi.fn<typeof original.$call>(original.$call)
  const client = { ...original, $call: call }
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  call
    .mockImplementationOnce(async (...args) => {
      await gate
      return original.$call(...args)
    })
    .mockImplementationOnce(original.$call)
    .mockRejectedValueOnce(error)
  const loading = reload(client, listDomains, undefined)
  const adding = addDomain.run(client, { kind: "subdomain", label: "acme" }).finally(release)
  await Promise.all([
    expect(loading).rejects.toBe(error),
    expect(adding).resolves.toMatchObject({ domain: { kind: "subdomain" } })
  ])
  expect(cached(client)).toMatchObject({ status: "error", error, data: undefined })
})

it("keeps changes made while a refresh was on its way", async () => {
  const { client: original } = browser()
  const call = vi.fn<typeof original.$call>(original.$call)
  const client = { ...original, $call: call }
  await reload(client, listDomains, undefined)
  const { domain: old } = await addDomain.run(client, { kind: "subdomain", label: "acme" })
  const stale = await original.$call("domains", "list")
  let release!: () => void
  call.mockReturnValueOnce(
    new Promise((resolve) => {
      release = () => resolve(stale)
    })
  )
  const refresh = reload(client, listDomains, undefined)
  await removeDomain.run(client, { domainId: old.id })
  const { domain: added } = await addDomain.run(client, { kind: "subdomain", label: "other" })
  release()
  await refresh
  expect(cached(client)?.data?.domains).toEqual([added])
})

it("keeps a failed load's error", async () => {
  const { client } = browser(null)
  await expect(reload(client, listDomains, undefined)).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
  expect(cached(client)).toMatchObject({ status: "error", error: { code: "UNAUTHENTICATED" } })
})

it("adds, checks, makes primary and removes domains", async () => {
  const { client } = browser()
  await reload(client, listDomains, undefined)
  const { domain: subdomain } = await addDomain.run(client, { kind: "subdomain", label: "acme" })
  const { domain: custom } = await addDomain.run(client, { kind: "custom", hostname: "links.acme.com" })
  const shown = () => cached(client)?.data?.domains ?? []
  expect(shown().map((domain) => [domain.hostname, domain.status, domain.primary])).toEqual([
    ["acme.yourapp.com", "active", true],
    ["links.acme.com", "pending", false]
  ])
  await checkDomain.run(client, { domainId: custom.id })
  // It was checked a moment ago, so checking again waits, and the domain isn't left busy.
  await expect(checkDomain.run(client, { domainId: custom.id })).rejects.toMatchObject({ code: "RATE_LIMITED" })
  expect(queryClientFor(client).isMutating()).toBe(0)
  await setPrimaryDomain.run(client, { domainId: subdomain.id, primary: true })
  await expect(setPrimaryDomain.run(client, { domainId: subdomain.id, primary: false })).resolves.toMatchObject({
    domain: { primary: false }
  })
  expect(shown().map((domain) => domain.primary)).toEqual([false, false])
  await setPrimaryDomain.run(client, { domainId: subdomain.id, primary: true })
  expect(shown().map((domain) => domain.primary)).toEqual([true, false])
  await removeDomain.run(client, { domainId: custom.id })
  expect(shown().map((domain) => domain.hostname)).toEqual(["acme.yourapp.com"])
  // Someone else may have removed it already, which is as good.
  await expect(removeDomain.run(client, { domainId: custom.id })).resolves.toBeUndefined()
  await expect(checkDomain.run(client, { domainId: custom.id })).rejects.toMatchObject({ code: "NOT_FOUND" })
})

it("shows what a check found", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    const { client, prove, route } = browser()
    await reload(client, listDomains, undefined)
    const { domain: custom } = await addDomain.run(client, { kind: "custom", hostname: "links.acme.com" })
    prove(domainFromJson(custom))
    route(custom.hostname)
    await checkDomain.run(client, { domainId: custom.id })
    vi.setSystemTime(Date.now() + 11_000)
    await expect(checkDomain.run(client, { domainId: custom.id })).resolves.toMatchObject({
      domain: { status: "active", primary: true }
    })
    expect(cached(client)?.data?.domains).toMatchObject([{ id: custom.id, status: "active" }])
  } finally {
    vi.useRealTimers()
  }
})

it("drops late reads and writes on reset without creating a list on the next write", async () => {
  const { client, hold } = browser()
  const release = hold("POST")
  const adding = addDomain.run(client, { kind: "subdomain", label: "acme" })
  repository.reset(client)
  release()
  await expect(adding).rejects.toMatchObject({ name: "AbortError" })
  const show = hold("GET")
  const loading = reload(client, listDomains, undefined)
  repository.reset(client)
  show()
  await expect(loading).rejects.toMatchObject({ code: "ABORTED" })
  expect(cached(client)?.data).toBeUndefined()
  await addDomain.run(client, { kind: "subdomain", label: "other" })
  expect(cached(client)?.data).toBeUndefined()
})
