import { queryClientFor } from "@better-apps/query"
import { BetterAppsClientError } from "better-apps/client"
import { describe, expect, it, vi } from "vite-plus/test"
import { cookieOf } from "../test/app"
import { browser } from "../test/browser"
import { createShortLinksClient } from "./client"
import { createShortLinksRepository } from "./query"

const inv1 = { subjectType: "invoice", subjectId: "inv-1" } as const
const docs = { url: "https://docs.test/start" }

describe("short links client", () => {
  it.each([401, 403, 503])("keeps previously loaded records only for temporary failures (%i)", async (status) => {
    const { client, api, as, app } = browser()
    await api.create({ target: inv1 }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const links = createShortLinksClient<typeof app>({ ...client, $call: call })
    await links.load(inv1)
    const records = () => links.list(inv1)?.links
    expect(records()).toHaveLength(1)
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(links.load(inv1)).rejects.toBe(error)
    expect(records()).toHaveLength(status === 503 ? 1 : 0)
  })

  it("keeps list filters when creating a link after a 401", async () => {
    const { client, app } = browser()
    const call = vi.fn<typeof client.$call>(client.$call)
    const links = createShortLinksClient<typeof app>({ ...client, $call: call })
    await links.load(inv1)
    await links.load()
    const error = new BetterAppsClientError("UNAUTHORIZED", "", { status: 401 })
    call.mockRejectedValueOnce(error)
    await expect(links.load()).rejects.toBe(error)
    const link = await links.create({ target: docs })

    expect(links.list()?.links).toEqual([link])
    expect(links.list(inv1)?.links).toEqual([])
  })

  it.each([403, 404])("ignores only pending creations covered by a refused list (%i)", async (status) => {
    const { client, app } = browser()
    const call = vi.fn<typeof client.$call>(client.$call)
    const links = createShortLinksClient<typeof app>({ ...client, $call: call })
    await links.load(inv1)
    await links.load()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const delayed: typeof client.$call = async (...args) => {
      await gate
      return client.$call(...args)
    }
    call.mockImplementationOnce(delayed).mockImplementationOnce(delayed)
    const hidden = links.create({ target: inv1 })
    const visible = links.create({ target: docs })
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(4))
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(links.load(inv1)).rejects.toBe(error)
    release()
    const [, link] = await Promise.all([hidden, visible])

    expect(links.list(inv1)?.links).toEqual([])
    expect(links.list()?.links).toEqual([link])
  })

  it("removes refused links from overlapping lists and retains unrelated links", async () => {
    const { client, api, as, app } = browser()
    await api.create({ target: inv1 }, as("ada"))
    const { link } = await api.create({ target: docs }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const links = createShortLinksClient<typeof app>({ ...client, $call: call })
    await links.load()
    const error = new BetterAppsClientError("FORBIDDEN", "", { status: 403 })
    call.mockRejectedValueOnce(error)
    await expect(links.load(inv1)).rejects.toBe(error)
    expect(links.list()?.links.map((row) => row.id)).toEqual([link.id])
  })

  it("loads a record's links with their dates as Dates, sharing a load under way", async () => {
    const { api, as, links, requests } = browser()
    await api.create({ target: inv1, expiresAt: new Date(Date.now() + 60_000) }, as("ada"))
    const first = links.load(inv1)
    const second = links.load(inv1)
    expect(links.list(inv1)?.state).toBe("loading")
    await Promise.all([first, second])
    expect(requests).toEqual(["GET /api/apps/short-links"])
    const list = links.list(inv1)
    expect(list?.state).toBe("ready")
    expect(list?.links).toHaveLength(1)
    expect(list?.links[0]?.createdAt).toBeInstanceOf(Date)
    expect(list?.links[0]?.expiresAt).toBeInstanceOf(Date)
    expect(list?.links[0]?.shortUrl).toMatch(/^https:\/\/app\.test\/s\//)
  })

  it("pages through a list with loadMore", async () => {
    const { api, as, links } = browser()
    for (let index = 0; index < 22; index += 1) {
      await api.create({ target: docs }, as("ada"))
    }
    await links.load()
    expect(links.list()?.links).toHaveLength(20)
    await links.loadMore()
    const list = links.list()
    expect(list?.links).toHaveLength(22)
    expect(list?.cursor).toBeNull()
    // Nothing more to load.
    await links.loadMore()
    expect(links.list()?.links).toHaveLength(22)
  })

  it("puts new links first in the lists they belong in, and shows changes and removals in all of them", async () => {
    const { links } = browser()
    await Promise.all([links.load(inv1), links.load(), links.load({ owner: "user" })])
    const link = await links.create({ target: inv1, grantsView: true })
    const url = await links.create({ target: docs, owner: "user" })

    expect(links.list(inv1)?.links.map((shown) => shown.code)).toEqual([link.code])
    expect(links.list()?.links.map((shown) => shown.code)).toEqual([url.code, link.code])
    expect(links.list({ owner: "user" })?.links.map((shown) => shown.code)).toEqual([url.code])

    const off = await links.update({ linkId: link.id, enabled: false })
    expect(off.enabled).toBe(false)
    expect(links.list(inv1)?.links[0]?.enabled).toBe(false)
    expect(links.list()?.links[1]?.enabled).toBe(false)

    await links.remove(link.id)
    expect(links.list(inv1)?.links).toEqual([])
    expect(links.list()?.links.map((shown) => shown.code)).toEqual([url.code])
  })

  it("keeps the most opened links first when creating a link across cached pages", async () => {
    const { api, as, client, links } = browser()
    const { link: popular } = await api.create({ target: inv1 }, as("ada"))
    await api.recordClicks({ linkId: popular.id, clicks: [{ at: new Date() }] })
    const { link: older } = await api.create({ target: inv1 }, as("ada"))
    const { listLinks } = createShortLinksRepository().endpoints
    const filter = { ...inv1, sort: "clicks", limit: 1 } as const
    await listLinks.run(client, filter)
    await listLinks.more(client, filter)
    const added = await links.create({ target: inv1 })
    expect(links.list(filter)?.links.map((row) => row.id)).toEqual([popular.id, added.id])
    await listLinks.more(client, filter)
    expect(links.list(filter)?.links.map((row) => row.id)).toEqual([popular.id, added.id, older.id])
  })

  it("reports a failed refresh on the sorted list without failing a successful creation", async () => {
    const { client, app } = browser()
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status: 503 })
    const call = vi.fn<typeof client.$call>(client.$call)
    const links = createShortLinksClient<typeof app>({ ...client, $call: call })
    const filter = { ...inv1, sort: "clicks" } as const
    await links.load(filter)
    call.mockImplementationOnce(client.$call).mockRejectedValueOnce(error)
    const link = await links.create({ target: inv1 })
    expect(links.list(filter)?.error).toBe(error)
    await links.load(filter)
    expect(links.list(filter)?.links.map((row) => row.id)).toEqual([link.id])
  })

  it("takes a link out of the lists when someone else removed it first", async () => {
    const { api, links } = browser()
    const link = await links.create({ target: docs })
    await links.load()
    await api.remove({ linkId: link.id })
    await links.remove(link.id)
    expect(links.list()?.links).toEqual([])
  })

  it("keeps a link made while the first page was on its way, though the page was read before it", async () => {
    const { api, as, links, hold } = browser()
    const { link: existing } = await api.create({ target: inv1 }, as("ada"))
    const { link: elsewhere } = await api.create({ target: docs }, as("ada"))
    const release = hold("GET", { answer: true })
    const loading = links.load(inv1)
    const all = links.load()
    const link = await links.create({ target: inv1, grantsView: true })
    release()
    await Promise.all([loading, all])
    const list = links.list(inv1)
    expect(list?.state).toBe("ready")
    expect(list?.links.map((shown) => shown.code).sort()).toEqual([link.code, existing.code].sort())
    expect(
      links
        .list()
        ?.links.map((row) => row.id)
        .sort()
    ).toEqual([existing.id, elsewhere.id, link.id].sort())
  })

  it("keeps a removed link out, and a change in, when a reload read before them answers after", async () => {
    const { api, as, links, hold } = browser()
    const { link: gone } = await api.create({ target: inv1 }, as("ada"))
    const { link: kept } = await api.create({ target: inv1 }, as("ada"))
    await links.load(inv1)
    const release = hold("GET", { answer: true })
    const reloading = links.load(inv1)
    await links.remove(gone.id)
    await links.update({ linkId: kept.id, enabled: false })
    release()
    await reloading
    const list = links.list(inv1)
    expect(list?.links.map((shown) => [shown.code, shown.enabled])).toEqual([[kept.code, false]])
    // A later load has nothing to catch up on.
    await links.load(inv1)
    expect(links.list(inv1)?.links.map((shown) => shown.code)).toEqual([kept.code])
  })

  it("keeps a failed load's error, and throws it", async () => {
    const { links } = browser(null)
    await expect(links.load()).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
    const list = links.list()
    expect(list?.state).toBe("error")
    expect(list?.error).toMatchObject({ code: "UNAUTHENTICATED" })
  })

  it("drops what reset() cancelled, so nothing loaded for one person shows for the next", async () => {
    const { links, hold } = browser()
    const release = hold("GET")
    const loading = links.load(inv1)
    links.reset()
    release()
    await expect(loading).rejects.toMatchObject({ code: "ABORTED" })
    expect(links.list(inv1).state).toBe("idle")
  })

  it("shares public sign-in checks and discards a late answer on reset", async () => {
    const { client, api, as, links, open, requests, cookies, hold } = browser(null)
    const { link } = await api.create({ target: inv1, grantsView: true, signIn: true }, as("ada"))
    cookies.push(cookieOf(await open(link.code).response))
    const { needsSignIn } = createShortLinksRepository().endpoints
    const check = () => needsSignIn.run(client, inv1)
    const [a, b] = await Promise.all([check(), check()])
    expect(a).toEqual({ needsSignIn: true })
    expect(b).toEqual(a)
    expect(requests).toEqual(["GET /api/apps/short-links/subjects/invoice/inv-1/access"])
    links.reset()
    const release = hold("GET")
    const late = check().catch(() => undefined)
    links.reset()
    release()
    await late
    expect(queryClientFor(client).getQueryData(needsSignIn.key(inv1))).toBeUndefined()
  })

  it("surfaces an unknown subject instead of silently allowing access", async () => {
    const { client } = browser(null)
    const { needsSignIn } = createShortLinksRepository().endpoints
    const missing = { subjectType: "order", subjectId: "o-1" }
    await expect(needsSignIn.run(client, missing)).rejects.toThrow("order")
    expect(queryClientFor(client).getQueryState(needsSignIn.key(missing))).toMatchObject({
      status: "error",
      data: undefined
    })
  })
})
