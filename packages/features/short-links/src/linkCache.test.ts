import { queryClientFor, reload, type InfiniteData } from "@better-apps/query"
import { BetterAppsClientError, type Serialized } from "better-apps/client"
import { describe, expect, it, vi } from "vite-plus/test"
import { cookieOf } from "../test/app"
import { browser } from "../test/browser"
import { linkList, linkFromJson, type LinkPage, type LinkFilter } from "./query"
import { createShortLinksRepository } from "./query"

const inv1 = { subjectType: "invoice", subjectId: "inv-1" } as const
const docs = { url: "https://docs.test/start" }

const repository = createShortLinksRepository()
const { createLink, updateLink, removeLink, listLinks } = repository.endpoints
function cached(client: object, filter: LinkFilter = {}) {
  const state = queryClientFor(client).getQueryState<InfiniteData<Serialized<LinkPage>, string | null>>(
    listLinks.key(filter)
  )
  return linkList(state?.data, state?.error ?? null, state?.fetchStatus === "fetching")
}

describe("short link lists", () => {
  it.each([401, 403, 503])("keeps previously loaded records only for temporary failures (%i)", async (status) => {
    const { client: original, api, as } = browser()
    await api.create({ target: inv1 }, as("ada"))
    const call = vi.fn<typeof original.$call>(original.$call)
    const client = { ...original, $call: call }
    await reload(client, listLinks, inv1)
    const records = () => cached(client, inv1)?.links
    expect(records()).toHaveLength(1)
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(reload(client, listLinks, inv1)).rejects.toBe(error)
    expect(records()).toHaveLength(status === 503 ? 1 : 0)
  })

  it("keeps list filters when creating a link after a 401", async () => {
    const { client: original } = browser()
    const call = vi.fn<typeof original.$call>(original.$call)
    const client = { ...original, $call: call }
    await reload(client, listLinks, inv1)
    await reload(client, listLinks, {})
    const error = new BetterAppsClientError("UNAUTHORIZED", "", { status: 401 })
    call.mockRejectedValueOnce(error)
    await expect(reload(client, listLinks, {})).rejects.toBe(error)
    const { link } = await createLink.run(client, { target: docs })

    expect(cached(client)?.links).toEqual([linkFromJson(link)])
    expect(cached(client, inv1)?.links).toEqual([])
  })

  it.each([403, 404])("ignores only pending creations covered by a refused list (%i)", async (status) => {
    const { client: original } = browser()
    const call = vi.fn<typeof original.$call>(original.$call)
    const client = { ...original, $call: call }
    await reload(client, listLinks, inv1)
    await reload(client, listLinks, {})
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const delayed: typeof original.$call = async (...args) => {
      await gate
      return original.$call(...args)
    }
    call.mockImplementationOnce(delayed).mockImplementationOnce(delayed)
    const hidden = createLink.run(client, { target: inv1 })
    const visible = createLink.run(client, { target: docs })
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(4))
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(reload(client, listLinks, inv1)).rejects.toBe(error)
    release()
    const [, { link }] = await Promise.all([hidden, visible])

    expect(cached(client, inv1)?.links).toEqual([])
    expect(cached(client)?.links).toEqual([linkFromJson(link)])
  })

  it("removes refused links from overlapping lists and retains unrelated links", async () => {
    const { client: original, api, as } = browser()
    await api.create({ target: inv1 }, as("ada"))
    const { link } = await api.create({ target: docs }, as("ada"))
    const call = vi.fn<typeof original.$call>(original.$call)
    const client = { ...original, $call: call }
    await reload(client, listLinks, {})
    const error = new BetterAppsClientError("FORBIDDEN", "", { status: 403 })
    call.mockRejectedValueOnce(error)
    await expect(reload(client, listLinks, inv1)).rejects.toBe(error)
    expect(cached(client)?.links.map((row) => row.id)).toEqual([link.id])
  })

  it("loads a record's links with their dates as Dates, sharing a load under way", async () => {
    const { api, as, client, requests } = browser()
    await api.create({ target: inv1, expiresAt: new Date(Date.now() + 60_000) }, as("ada"))
    const first = reload(client, listLinks, inv1)
    const second = reload(client, listLinks, inv1)
    expect(cached(client, inv1)?.state).toBe("loading")
    await Promise.all([first, second])
    expect(requests).toEqual(["GET /api/apps/short-links"])
    const list = cached(client, inv1)
    expect(list?.state).toBe("ready")
    expect(list?.links).toHaveLength(1)
    expect(list?.links[0]?.createdAt).toBeInstanceOf(Date)
    expect(list?.links[0]?.expiresAt).toBeInstanceOf(Date)
    expect(list?.links[0]?.shortUrl).toMatch(/^https:\/\/app\.test\/s\//)
  })

  it("stops at the end of a paginated list", async () => {
    const { api, as, client } = browser()
    for (let index = 0; index < 22; index += 1) {
      await api.create({ target: docs }, as("ada"))
    }
    await reload(client, listLinks, {})
    expect(cached(client)?.links).toHaveLength(20)
    await listLinks.more(client, {})
    const list = cached(client)
    expect(list?.links).toHaveLength(22)
    expect(list?.cursor).toBeNull()
    // Nothing more to load.
    await listLinks.more(client, {})
    expect(cached(client)?.links).toHaveLength(22)
  })

  it("puts new links first in the lists they belong in, and shows changes and removals in all of them", async () => {
    const { client } = browser()
    await Promise.all([
      reload(client, listLinks, inv1),
      reload(client, listLinks, {}),
      reload(client, listLinks, { owner: "user" })
    ])
    const { link } = await createLink.run(client, { target: inv1, grantsView: true })
    const { link: url } = await createLink.run(client, { target: docs, owner: "user" })

    expect(cached(client, inv1)?.links.map((shown) => shown.code)).toEqual([link.code])
    expect(cached(client)?.links.map((shown) => shown.code)).toEqual([url.code, link.code])
    expect(cached(client, { owner: "user" })?.links.map((shown) => shown.code)).toEqual([url.code])

    const { link: off } = await updateLink.run(client, { linkId: link.id, enabled: false })
    expect(off.enabled).toBe(false)
    expect(cached(client, inv1)?.links[0]?.enabled).toBe(false)
    expect(cached(client)?.links[1]?.enabled).toBe(false)

    await removeLink.run(client, { linkId: link.id })
    expect(cached(client, inv1)?.links).toEqual([])
    expect(cached(client)?.links.map((shown) => shown.code)).toEqual([url.code])
  })

  it("keeps the most opened links first when creating a link across cached pages", async () => {
    const { api, as, client } = browser()
    const { link: popular } = await api.create({ target: inv1 }, as("ada"))
    await api.recordClicks({ linkId: popular.id, clicks: [{ at: new Date() }] })
    const { link: older } = await api.create({ target: inv1 }, as("ada"))
    const filter = { ...inv1, sort: "clicks", limit: 1 } as const
    await listLinks.run(client, filter)
    await listLinks.more(client, filter)
    const { link: added } = await createLink.run(client, { target: inv1 })
    expect(cached(client, filter)?.links.map((row) => row.id)).toEqual([popular.id, added.id])
    await listLinks.more(client, filter)
    expect(cached(client, filter)?.links.map((row) => row.id)).toEqual([popular.id, added.id, older.id])
  })

  it("reports a failed refresh on the sorted list without failing a successful creation", async () => {
    const { client: original } = browser()
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status: 503 })
    const call = vi.fn<typeof original.$call>(original.$call)
    const client = { ...original, $call: call }
    const filter = { ...inv1, sort: "clicks" } as const
    await reload(client, listLinks, filter)
    call.mockImplementationOnce(original.$call).mockRejectedValueOnce(error)
    const { link } = await createLink.run(client, { target: inv1 })
    expect(cached(client, filter)?.error).toBe(error)
    await reload(client, listLinks, filter)
    expect(cached(client, filter)?.links.map((row) => row.id)).toEqual([link.id])
  })

  it("takes a link out of the lists when someone else removed it first", async () => {
    const { api, client } = browser()
    const { link } = await createLink.run(client, { target: docs })
    await reload(client, listLinks, {})
    await api.remove({ linkId: link.id })
    await removeLink.run(client, { linkId: link.id })
    expect(cached(client)?.links).toEqual([])
  })

  it("keeps a link made while the first page was on its way, though the page was read before it", async () => {
    const { api, as, client, hold } = browser()
    const { link: existing } = await api.create({ target: inv1 }, as("ada"))
    const { link: elsewhere } = await api.create({ target: docs }, as("ada"))
    const release = hold("GET", { answer: true })
    const loading = reload(client, listLinks, inv1)
    const all = reload(client, listLinks, {})
    const { link } = await createLink.run(client, { target: inv1, grantsView: true })
    release()
    await Promise.all([loading, all])
    const list = cached(client, inv1)
    expect(list?.state).toBe("ready")
    expect(list?.links.map((shown) => shown.code).sort()).toEqual([link.code, existing.code].sort())
    expect(
      cached(client)
        ?.links.map((row) => row.id)
        .sort()
    ).toEqual([existing.id, elsewhere.id, link.id].sort())
  })

  it("keeps a removed link out, and a change in, when a reload read before them answers after", async () => {
    const { api, as, client, hold } = browser()
    const { link: gone } = await api.create({ target: inv1 }, as("ada"))
    const { link: kept } = await api.create({ target: inv1 }, as("ada"))
    await reload(client, listLinks, inv1)
    const release = hold("GET", { answer: true })
    const reloading = reload(client, listLinks, inv1)
    await removeLink.run(client, { linkId: gone.id })
    await updateLink.run(client, { linkId: kept.id, enabled: false })
    release()
    await reloading
    const list = cached(client, inv1)
    expect(list?.links.map((shown) => [shown.code, shown.enabled])).toEqual([[kept.code, false]])
    // A later load has nothing to catch up on.
    await reload(client, listLinks, inv1)
    expect(cached(client, inv1)?.links.map((shown) => shown.code)).toEqual([kept.code])
  })

  it("keeps a failed load's error, and throws it", async () => {
    const { client } = browser(null)
    await expect(reload(client, listLinks, {})).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
    const list = cached(client)
    expect(list?.state).toBe("error")
    expect(list?.error).toMatchObject({ code: "UNAUTHENTICATED" })
  })

  it("drops what reset() cancelled, so nothing loaded for one person shows for the next", async () => {
    const { client, hold } = browser()
    const release = hold("GET")
    const loading = reload(client, listLinks, inv1)
    repository.reset(client)
    release()
    await expect(loading).rejects.toMatchObject({ code: "ABORTED" })
    expect(cached(client, inv1).state).toBe("idle")
  })

  it("shares public sign-in checks and discards a late answer on reset", async () => {
    const { client, api, as, open, requests, cookies, hold } = browser(null)
    const { link } = await api.create({ target: inv1, grantsView: true, signIn: true }, as("ada"))
    cookies.push(cookieOf(await open(link.code).response))
    const { needsSignIn } = createShortLinksRepository().endpoints
    const check = () => needsSignIn.run(client, inv1)
    const [a, b] = await Promise.all([check(), check()])
    expect(a).toEqual({ needsSignIn: true })
    expect(b).toEqual(a)
    expect(requests).toEqual(["GET /api/apps/short-links/subjects/invoice/inv-1/access"])
    repository.reset(client)
    const release = hold("GET")
    const late = check().catch(() => undefined)
    repository.reset(client)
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
