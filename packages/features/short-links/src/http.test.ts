// The calls at their addresses, through the app's handler: what each answers, and what it refuses.
import { describe, expect, it, vi } from "vite-plus/test"
import { expectCode, setup } from "../test/app.js"
import type { ShortLink } from "./index.js"

const inv1 = { subjectType: "invoice", subjectId: "inv-1" } as const
const docs = { url: "https://docs.test/start" }
const nextWeek = () => new Date(Date.now() + 7 * 24 * 60 * 60_000)

const linkOf = async (response: Response) => ((await response.json()) as { link: ShortLink }).link
const codeOf = async (response: Response) => ((await response.json()) as { error: { code: string } }).error.code

describe("a link's address", () => {
  it("is where create says it is, and reads, changes and removes the link", async () => {
    const { send } = setup()
    const created = await send("POST", "", { target: docs }, "bob")
    expect(created.status).toBe(201)
    const link = await linkOf(created)
    expect(created.headers.get("location")).toBe(`/api/apps/short-links/${link.id}`)

    const read = await send("GET", `/${link.id}`, undefined, "bob")
    expect(read.status).toBe(200)
    expect(await linkOf(read)).toEqual(link)

    const changed = await send("PATCH", `/${link.id}`, { enabled: false }, "bob")
    expect(changed.status).toBe(200)
    expect(await linkOf(changed)).toMatchObject({ id: link.id, enabled: false })

    const removed = await send("DELETE", `/${link.id}`, undefined, "bob")
    expect(removed.status).toBe(204)
    expect(await removed.text()).toBe("")
    for (const method of ["GET", "DELETE"]) {
      const again = await send(method, `/${link.id}`, undefined, "bob")
      expect(again.status).toBe(404)
      expect(await codeOf(again)).toBe("NOT_FOUND")
    }
  })

  it("isn't another organization's to read, change or remove", async () => {
    const { api, as, send } = setup()
    const { link } = await api.create({ target: docs }, as("bob"))
    expect((await send("GET", `/${link.id}`, undefined, "gus")).status).toBe(404)
    expect((await send("PATCH", `/${link.id}`, { enabled: false }, "gus")).status).toBe(404)
    expect((await send("DELETE", `/${link.id}`, undefined, "gus")).status).toBe(404)
  })
})

describe("the list", () => {
  it("takes its filters, order and page size from the query", async () => {
    const { api, as, send } = setup()
    const { link: older } = await api.create(
      { target: docs },
      { ...as("bob"), createdAt: new Date(Date.UTC(2026, 10, 9, 9)) }
    )
    const { link: newer } = await api.create(
      { target: inv1 },
      { ...as("bob"), createdAt: new Date(Date.UTC(2026, 10, 9, 10)) }
    )
    await api.recordClicks({ linkId: older.id, clicks: [{ at: new Date() }] })
    const list = async (query: string) => {
      const response = await send("GET", query, undefined, "bob")
      expect(response.status).toBe(200)
      const page = (await response.json()) as { links: ShortLink[]; cursor: string | null }
      return { ids: page.links.map(({ id }) => id), cursor: page.cursor }
    }
    expect(await list("")).toEqual({ ids: [newer.id, older.id], cursor: null })
    expect(await list("?sort=createdAt")).toEqual({ ids: [newer.id, older.id], cursor: null })
    expect(await list("?sort=clicks")).toEqual({ ids: [older.id, newer.id], cursor: null })
    expect((await list("?subjectType=invoice&subjectId=inv-1")).ids).toEqual([newer.id])

    const first = await list("?limit=1")
    expect(first).toEqual({ ids: [newer.id], cursor: expect.any(String) })
    expect((await list(`?limit=1&cursor=${encodeURIComponent(first.cursor ?? "")}`)).ids).toEqual([older.id])
  })

  it("refuses an order that isn't a link's field, and a field it doesn't take", async () => {
    const { send } = setup()
    for (const query of ["?sort=newest", "?order=clicks", "?limit=many"]) {
      const response = await send("GET", query, undefined, "bob")
      expect([query, response.status]).toEqual([query, 400])
      expect(await codeOf(response)).toBe("INVALID_INPUT")
    }
  })
})

describe("what a call takes", () => {
  it("refuses a field it doesn't take, rather than ignoring it", async () => {
    const { api, as, send } = setup()
    const { link } = await api.create({ target: docs }, as("bob"))
    const refused = [
      await send("POST", "", { target: docs, password: "hunter2" }, "bob"),
      await send("POST", "", { target: { ...docs, title: "Docs" } }, "bob"),
      await send("POST", "", { target: { ...docs, ...inv1 } }, "bob"),
      await send("PATCH", `/${link.id}`, { url: "https://docs.test/next" }, "bob"),
      await send("PATCH", `/${link.id}`, { code: "spring" }, "bob"),
      await send("GET", `/${link.id}/daily-clicks?from=2026-01-01&to=2026-01-02&zone=UTC`, undefined, "bob")
    ]
    for (const response of refused) {
      expect(response.status).toBe(400)
      expect(await codeOf(response)).toBe("INVALID_INPUT")
    }
    expect((await api.get({ linkId: link.id })).link).toEqual((await api.list({}, as("bob"))).links[0])
  })

  it("takes a target as it was read, with its type", async () => {
    const { send } = setup()
    const link = await linkOf(await send("POST", "", { target: { type: "url", ...docs } }, "bob"))
    expect(link.target).toEqual({ type: "url", ...docs })
    const target = { type: "url", url: "https://docs.test/next" }
    expect((await linkOf(await send("PATCH", `/${link.id}`, { target }, "bob"))).target).toEqual(target)

    const record = await linkOf(await send("POST", "", { target: { type: "subject", ...inv1 } }, "bob"))
    expect(record.target).toEqual({ type: "subject", ...inv1 })
    // A type has to fit what it's with, and a link to a record keeps its target.
    expect((await send("POST", "", { target: { type: "subject", ...docs } }, "bob")).status).toBe(400)
    expect((await send("PATCH", `/${link.id}`, { target: { type: "subject", ...inv1 } }, "bob")).status).toBe(400)
    expect((await send("PATCH", `/${record.id}`, { target }, "bob")).status).toBe(400)
  })

  it("takes an expiry as ISO text with a time and an offset, or as a Date from server code", async () => {
    const { api, as, send } = setup()
    const at = nextWeek()
    const local = `${new Date(at.getTime() + 2 * 60 * 60_000).toISOString().slice(0, -1)}+02:00`
    const link = await linkOf(await send("POST", "", { target: docs, expiresAt: at.toISOString() }, "bob"))
    expect(link.expiresAt).toBe(at.toISOString())
    expect((await linkOf(await send("POST", "", { target: docs, expiresAt: local }, "bob"))).expiresAt).toBe(
      at.toISOString()
    )
    expect((await api.create({ target: docs, expiresAt: at }, as("bob"))).link.expiresAt).toEqual(at)

    const noOffset = at.toISOString().slice(0, -1)
    for (const expiresAt of [at.toISOString().slice(0, 10), noOffset, at.getTime(), String(at), true, ""]) {
      expect([expiresAt, (await send("POST", "", { target: docs, expiresAt }, "bob")).status]).toEqual([expiresAt, 400])
      const change = await send("PATCH", `/${link.id}`, { expiresAt }, "bob")
      expect([expiresAt, change.status]).toEqual([expiresAt, 400])
    }
    expect((await linkOf(await send("PATCH", `/${link.id}`, { expiresAt: null }, "bob"))).expiresAt).toBeNull()
  })

  it("answers a code that's taken with 409", async () => {
    const { send } = setup()
    await send("POST", "", { target: docs, code: "spring" }, "bob")
    const response = await send("POST", "", { target: docs, code: "Spring" }, "bob")
    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("TAKEN")
  })
})

describe("an update that changes nothing", () => {
  it("answers the link, writes nothing and tells nobody", async () => {
    const t = setup()
    const expiresAt = nextWeek()
    const { link: web } = await t.api.create(
      { target: docs, metadata: { campaign: "spring", places: { b: 1, a: [2, 1] } }, expiresAt },
      { createdAt: new Date(Date.UTC(2026, 10, 9, 9)) }
    )
    const { link: record } = await t.api.create({ target: inv1, metadata: { canComment: true } }, t.as("bob"))
    const batch = vi.spyOn(t.app.db, "batch")
    const same = [
      {},
      { target: web.target as { type: "url"; url: string } },
      // It's stored as the browser writes it, so this is the same URL.
      { target: { url: "HTTPS://Docs.Test/start" } },
      { enabled: true },
      { expiresAt },
      { expiresAt: expiresAt.toISOString() },
      { grantsView: false as const },
      { metadata: { places: { a: [2, 1], b: 1 }, campaign: "spring" } }
    ]
    for (const change of same) {
      expect((await t.api.update({ linkId: web.id, ...change })).link).toEqual(web)
    }
    expect((await t.api.update({ linkId: record.id, metadata: { canComment: true } })).link).toEqual(record)
    expect(batch).not.toHaveBeenCalled()
    await t.app.deliverEvents()
    expect(t.events("link.updated")).toEqual([])

    // The order of a list does count.
    const moved = await t.api.update({ linkId: web.id, metadata: { campaign: "spring", places: { b: 1, a: [1, 2] } } })
    expect(moved.link.updatedAt.getTime()).toBeGreaterThan(web.updatedAt.getTime())
    await t.app.deliverEvents()
    expect(t.events("link.updated")).toHaveLength(1)
  })
})

describe("clicks", () => {
  it("are counted by day, by link and by where they came from, over days that both count", async () => {
    const { api, as, send } = setup()
    const { link: first } = await api.create({ target: docs }, as("bob"))
    const { link: second } = await api.create({ target: docs }, as("bob"))
    await api.recordClicks({
      linkId: first.id,
      clicks: [
        { at: "2026-01-01T00:00:00Z", host: "app.test" },
        { at: "2026-01-02T23:59:59Z", host: "app.test" }
      ]
    })
    await api.recordClicks({ linkId: second.id, clicks: [{ at: "2026-01-02T12:00:00Z", host: "links.acme.test" }] })
    const read = async (path: string) => {
      const response = await send("GET", path, undefined, "bob")
      expect(response.status).toBe(200)
      return response.json()
    }
    const range = "from=2026-01-01&to=2026-01-02"
    expect(await read(`/${first.id}/daily-clicks?${range}`)).toEqual({
      days: [
        { date: "2026-01-01", clicks: 1 },
        { date: "2026-01-02", clicks: 1 }
      ],
      total: 2
    })
    expect(await read(`/click-totals?linkIds=${first.id}&linkIds=${second.id}&${range}`)).toEqual({
      links: [
        { id: first.id, clicks: 2 },
        { id: second.id, clicks: 1 }
      ],
      total: 3
    })
    expect(
      await read(`/click-breakdown?linkIds=${first.id}&linkIds=${second.id}&by=host&limit=1&${range}&timeZone=UTC`)
    ).toEqual({ values: [{ value: "app.test", clicks: 2 }], total: 3 })
  })

  it("take a moment with an offset, or a Date, and nothing else", async () => {
    const { api, as } = setup()
    const { link } = await api.create({ target: docs }, as("bob"))
    for (const at of ["2026-01-01", "2026-01-01T12:00:00", 0 as unknown as string]) {
      await expectCode(api.recordClicks({ linkId: link.id, clicks: [{ at }] }), "INVALID_INPUT")
    }
    const clicks = [{ at: "2026-01-01T12:00:00+05:45" }, { at: new Date("2026-01-02T12:00:00Z") }]
    expect((await api.recordClicks({ linkId: link.id, clicks })).link.clicks).toBe(2)
  })
})

describe("a record's access", () => {
  it("says whether a link to it waits for sign-in, to anyone, signed in or not", async () => {
    const { send } = setup()
    const access = "/subjects/invoice/inv-1/access"
    for (const userId of [undefined, "bob"] as const) {
      const response = await send("GET", access, undefined, userId)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ needsSignIn: false })
    }
    expect((await send("GET", "/subjects/receipt/r-1/access")).status).toBe(400)
  })
})
