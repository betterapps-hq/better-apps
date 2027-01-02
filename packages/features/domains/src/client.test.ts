import { BetterAppsClientError } from "better-apps/client"
import { describe, expect, it, vi } from "vite-plus/test"
import { browser } from "../test/browser"
import { createDomainsClient } from "./client"

describe("domains client", () => {
  it("loads the organization's domains with their dates", async () => {
    const { api, as, domains } = browser()
    await api.add({ kind: "subdomain", label: "acme" }, as("ada"))
    expect(domains.current().state).toBe("idle")
    const loading = domains.load()
    expect(domains.current().state).toBe("loading")
    await loading
    const { state, list } = domains.current()
    expect(state).toBe("ready")
    expect(list).toMatchObject({ canManage: true, subdomainZone: "yourapp.com", customDomains: true, maxPerOrg: 10 })
    expect(list?.domains[0]?.createdAt).toBeInstanceOf(Date)
    expect(list?.domains[0]?.verifiedAt).toBeInstanceOf(Date)
    expect(list?.domains[0]?.lastCheckedAt).toBeNull()
  })

  it("shares a load under way", async () => {
    const { domains, requests } = browser()
    await Promise.all([domains.load(), domains.load()])
    expect(requests).toEqual(["GET /api/apps/domains"])
    await domains.load()
    expect(requests).toHaveLength(2)
  })

  it.each([401, 403, 503])("keeps the list only for temporary failures (%i)", async (status) => {
    const { client } = browser()
    const call = vi.fn<typeof client.$call>(client.$call)
    const domains = createDomainsClient({ ...client, $call: call })
    await domains.load()
    const list = domains.current().list
    expect(list).not.toBeNull()
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(domains.load()).rejects.toBe(error)
    expect(domains.current()).toMatchObject({ state: "error", error, list: status === 503 ? list : null })
  })

  it("keeps the settings screen mounted during a background refresh", async () => {
    const { domains, hold } = browser()
    await domains.load()
    const release = hold("GET")
    const refresh = domains.load()
    try {
      expect(domains.current().state).toBe("ready")
    } finally {
      release()
      await refresh
    }
  })

  it("finishes the first load with existing and newly added domains when a write overtakes it", async () => {
    const { api, as, domains, hold } = browser()
    const { domain: existing } = await api.add({ kind: "subdomain", label: "acme" }, as("ada"))
    const release = hold("GET")
    const loading = domains.load()
    const added = await domains.add({ kind: "custom", hostname: "links.acme.com" })
    release()
    await loading
    expect(domains.current().state).toBe("ready")
    expect(
      domains
        .current()
        .list?.domains.map((row) => row.id)
        .sort()
    ).toEqual([existing.id, added.id].sort())
  })

  it("reports a replacement load failure without rejecting the successful write", async () => {
    const { client } = browser()
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status: 503 })
    const call = vi.fn<typeof client.$call>(client.$call)
    const domains = createDomainsClient({ ...client, $call: call })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    call
      .mockImplementationOnce(async (...args) => {
        await gate
        return client.$call(...args)
      })
      .mockImplementationOnce(client.$call)
      .mockRejectedValueOnce(error)
    const loading = domains.load()
    const adding = domains.add({ kind: "subdomain", label: "acme" }).finally(release)
    await Promise.all([
      expect(loading).rejects.toBe(error),
      expect(adding).resolves.toMatchObject({ kind: "subdomain" })
    ])
    expect(domains.current()).toMatchObject({ state: "error", error, list: null })
  })

  it("keeps changes made while a refresh was on its way", async () => {
    const { client } = browser()
    const call = vi.fn<typeof client.$call>(client.$call)
    const domains = createDomainsClient({ ...client, $call: call })
    await domains.load()
    const old = await domains.add({ kind: "subdomain", label: "acme" })
    const stale = await client.$call("domains", "list")
    let release!: () => void
    call.mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve(stale)
      })
    )
    const refresh = domains.load()
    await domains.remove(old.id)
    const added = await domains.add({ kind: "subdomain", label: "other" })
    release()
    await refresh
    expect(domains.current().list?.domains).toEqual([added])
  })

  it("keeps a failed load's error", async () => {
    const { domains } = browser(null)
    await expect(domains.load()).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
    expect(domains.current()).toMatchObject({ state: "error", error: { code: "UNAUTHENTICATED" } })
  })

  it("adds, checks, makes primary and removes domains", async () => {
    const { domains } = browser()
    await domains.load()
    const subdomain = await domains.add({ kind: "subdomain", label: "acme" })
    const custom = await domains.add({ kind: "custom", hostname: "links.acme.com" })
    const shown = () => domains.current().list?.domains ?? []
    expect(shown().map((domain) => [domain.hostname, domain.status, domain.primary])).toEqual([
      ["acme.yourapp.com", "active", true],
      ["links.acme.com", "pending", false]
    ])
    await domains.check(custom.id)
    // It was checked a moment ago, so checking again waits, and the domain isn't left busy.
    await expect(domains.check(custom.id)).rejects.toMatchObject({ code: "RATE_LIMITED" })
    expect(domains.current().calls).toEqual({})
    await domains.setPrimary(subdomain.id)
    await expect(domains.setPrimary(subdomain.id, false)).resolves.toMatchObject({ primary: false })
    expect(shown().map((domain) => domain.primary)).toEqual([false, false])
    await domains.setPrimary(subdomain.id)
    expect(shown().map((domain) => domain.primary)).toEqual([true, false])
    await domains.remove(custom.id)
    expect(shown().map((domain) => domain.hostname)).toEqual(["acme.yourapp.com"])
    // Someone else may have removed it already, which is as good.
    await expect(domains.remove(custom.id)).resolves.toBeUndefined()
    await expect(domains.check(custom.id)).rejects.toMatchObject({ code: "NOT_FOUND" })
  })

  it("shows what a check found", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const { domains, prove, route } = browser()
      await domains.load()
      const custom = await domains.add({ kind: "custom", hostname: "links.acme.com" })
      prove(custom)
      route(custom.hostname)
      await domains.check(custom.id)
      vi.setSystemTime(Date.now() + 11_000)
      await expect(domains.check(custom.id)).resolves.toMatchObject({ status: "active", primary: true })
      expect(domains.current().list?.domains).toMatchObject([{ id: custom.id, status: "active" }])
    } finally {
      vi.useRealTimers()
    }
  })

  it("marks a domain busy while its call is under way", async () => {
    const { domains, hold } = browser()
    await domains.load()
    const added = await domains.add({ kind: "subdomain", label: "acme" })
    const release = hold("DELETE")
    const removing = domains.remove(added.id)
    expect(domains.current().calls).toEqual({ [added.id]: "remove" })
    release()
    await removing
    expect(domains.current().calls).toEqual({})
  })

  it("drops answers for the person before a reset", async () => {
    const { domains, hold } = browser()
    await domains.load()
    const release = hold("POST")
    const adding = domains.add({ kind: "subdomain", label: "acme" })
    domains.reset()
    release()
    await expect(adding).rejects.toMatchObject({ name: "AbortError" })
    expect(domains.current()).toEqual({ state: "idle", error: null, list: null, calls: {} })
    const releaseList = hold("GET")
    const loading = domains.load()
    domains.reset()
    releaseList()
    await loading
    expect(domains.current().state).toBe("idle")
  })

  it("adds to nothing before the list loads", async () => {
    const { domains } = browser()
    await domains.add({ kind: "subdomain", label: "acme" })
    expect(domains.current().list).toBeNull()
  })
})
