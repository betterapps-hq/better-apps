import { describe, expect, it, vi } from "vite-plus/test"
import { cookieOf, documents, expectCode, invoices, options, setup } from "../test/app.js"
import { generateCode, isValidCode, linkModel, shortLinks, type LinkRules, type ShortLink } from "./index.js"

const inv1 = { subjectType: "invoice", subjectId: "inv-1" } as const
const docs = { url: "https://docs.test/start" }
const tomorrow = () => new Date(Date.now() + 24 * 60 * 60_000)

describe("codes", () => {
  it("are random lowercase letters and digits of the asked length", () => {
    const codes = Array.from({ length: 200 }, () => generateCode())
    expect(codes.every((code) => /^[a-z0-9]{8}$/.test(code))).toBe(true)
    expect(new Set(codes).size).toBe(200)
    expect(generateCode(32)).toHaveLength(32)
    // Every character turns up, so none is left out of the alphabet.
    expect(new Set(Array.from({ length: 100 }, () => generateCode(32)).join("")).size).toBe(36)
  })

  it("allow custom codes of letters, digits, - and _", () => {
    expect(["a", "spring-sale", "Q4_report", "x".repeat(64)].every(isValidCode)).toBe(true)
    expect(["", "a b", "café", "a/b", "a.b", "x".repeat(65)].some(isValidCode)).toBe(false)
  })
})

describe("short links options", () => {
  it("refuse setups that can't work", () => {
    expect(() => shortLinks({ path: "s" })).toThrow("must start with /")
    expect(() => shortLinks({ path: "/s/" })).toThrow("trailing /")
    expect(() => shortLinks({ codeLength: 5 })).toThrow("`codeLength`")
    expect(() => shortLinks({ codeLength: 7.5 })).toThrow("`codeLength`")
    expect(() => shortLinks({ baseUrl: "go.example.com" })).toThrow("`baseUrl`")
    expect(() => shortLinks({ baseUrl: "ftp://go.example.com" })).toThrow("`baseUrl`")
    expect(() => shortLinks({ baseUrl: "https:go.example.com" })).toThrow("`baseUrl`")
    expect(() => shortLinks({ baseUrl: "https://go.example.com/?ref=1" })).toThrow("`baseUrl`")
    expect(() => shortLinks({ baseUrl: "https://go.example.com/?" })).toThrow("`baseUrl`")
    expect(() => shortLinks({ baseUrl: "https://go.example.com/#top" })).toThrow("`baseUrl`")
    expect(() => shortLinks({ baseUrl: "https://ada:secret@go.example.com" })).toThrow("`baseUrl`")
    expect(() => shortLinks({ cookie: { name: "a b" } })).toThrow("cookie name")
    expect(() => shortLinks({ cookie: { maxAge: 0 } })).toThrow("`maxAge`")
    expect(() => shortLinks({ cookie: { domain: "example.test/" } })).toThrow("cookie's domain")
    expect(() => shortLinks({ baseUrl: "https://go.other.test", cookie: { domain: "example.test" } })).toThrow(
      "under the cookie's domain"
    )
    expect(() => shortLinks({ baseUrl: "https://go.example.test", cookie: { domain: ".example.test" } })).not.toThrow()
  })

  it("take a baseUrl on any host, including local addresses, which z.httpUrl would refuse", () => {
    for (const baseUrl of [
      "http://127.0.0.1:4190",
      "http://[::1]:4190",
      "http://localhost:4190",
      "https://go.example.com/go"
    ]) {
      expect(() => shortLinks({ baseUrl })).not.toThrow()
    }
  })
})

describe("create", () => {
  it("makes a link to a URL, owned by the actor's organization, with a short URL from the request", async () => {
    const { api, as, send, events } = setup()
    const { link } = await api.create({ target: docs }, as("ada"))
    expect(link).toMatchObject({
      owner: { type: "org", id: "acme" },
      orgId: "acme",
      createdBy: "ada",
      target: { type: "url", url: "https://docs.test/start" },
      grantsView: false,
      enabled: true,
      expiresAt: null,
      clicks: 0,
      lastClickedAt: null,
      shortUrl: `/s/${link.code}`
    })
    expect(link.code).toMatch(/^[a-z0-9]{8}$/)
    expect(events("link.created")[0]?.data).toMatchObject({ link: { code: link.code } })

    const response = await send("POST", "", { target: docs, owner: "user" }, "bob")
    expect(response.status).toBe(201)
    const { link: mine } = (await response.json()) as { link: ShortLink }
    expect(response.headers.get("location")).toBe(`/api/apps/short-links/${mine.id}`)
    expect(mine.owner).toEqual({ type: "user", id: "bob" })
    expect(mine.shortUrl).toBe(`https://app.test/s/${mine.code}`)
  })

  it("belongs to its maker outside any organization, and uses baseUrl and path for short URLs", async () => {
    const { api, as } = setup({ baseUrl: "https://go.test/", path: "/l" })
    const { link } = await api.create({ target: docs }, as("solo"))
    expect(link).toMatchObject({ owner: { type: "user", id: "solo" }, orgId: null })
    expect(link.shortUrl).toBe(`https://go.test/l/${link.code}`)
    await expectCode(api.create({ target: docs, owner: "org" }, as("solo")), "INVALID_INPUT")
  })

  it("needs someone signed in, unless trusted server code makes the link for itself", async () => {
    const { api, send } = setup()
    await expectCode(api.create({ target: docs }, { actor: null }), "UNAUTHENTICATED")
    expect((await send("POST", "", { target: docs })).status).toBe(401)
    expect((await api.create({ target: docs })).link).toMatchObject({
      owner: { type: "app", id: null },
      createdBy: null
    })
  })

  it("lets only managers make an organization's URL links, and members who may share make its record links", async () => {
    const invoice: LinkRules = { ...options.subjects.invoice, canShare: () => true }
    const { api, as, identity } = setup({ subjects: { ...options.subjects, invoice } })
    // Cy doesn't manage Acme's links, so a link is Cy's own by default, and a URL link can't be Acme's.
    expect((await api.create({ target: docs }, as("cy"))).link.owner).toEqual({ type: "user", id: "cy" })
    expect((await api.create({ target: inv1 }, as("cy"))).link.owner).toEqual({ type: "user", id: "cy" })
    await expectCode(api.create({ target: docs, owner: "org" }, as("cy")), "FORBIDDEN")
    // A link that grants access is Acme's, and Cy, who made it, manages it while a member.
    const { link: shared } = await api.create({ target: inv1, grantsView: true }, as("cy"))
    expect(shared.owner).toEqual({ type: "org", id: "acme" })
    expect((await api.update({ linkId: shared.id, enabled: false }, as("cy"))).link.enabled).toBe(false)
    expect((await api.list({ owner: "org" }, as("cy"))).links.map((link) => link.code)).toEqual([shared.code])
    const departed = { actor: { ...identity.actor("cy"), orgId: "globex" } }
    await expectCode(api.update({ linkId: shared.id, enabled: true }, departed), "NOT_FOUND")
    expect((await api.update({ linkId: shared.id, enabled: true }, as("ada"))).link.enabled).toBe(true)
  })

  it("checks URLs: full ones only, no unsafe schemes, and what validateUrl says", async () => {
    const { api, as } = setup({
      validateUrl: ({ url }) => url.hostname !== "evil.test" && (url.protocol === "https:" || "Links must use https.")
    })
    await expectCode(api.create({ target: { url: "/relative" } }, as("ada")), "INVALID_INPUT")
    await expectCode(api.create({ target: { url: "javascript:alert(1)" } }, as("ada")), "INVALID_INPUT")
    await expectCode(api.create({ target: { url: "data:text/html,hi" } }, as("ada")), "INVALID_INPUT")
    await expectCode(api.create({ target: { url: "https://evil.test/" } }, as("ada")), "INVALID_INPUT")
    await expect(api.create({ target: { url: "http://docs.test/" } }, as("ada"))).rejects.toThrow(
      "Links must use https."
    )
    await expect(api.create({ target: { url: "https://evil.test/" } }, as("ada"))).rejects.toThrow(
      "That URL isn't allowed here."
    )
    const { link } = await api.create({ target: { url: "HTTPS://Docs.Test/a b" } }, as("ada"))
    expect(link.target).toEqual({ type: "url", url: "https://docs.test/a%20b" })
  })

  it("lets nobody link to a web address from a browser until the app says which are fine", async () => {
    const { api, as, send } = setup({ validateUrl: undefined })
    const elsewhere = { target: { url: "https://evil.test/sign-in" } }
    expect((await send("POST", "", elsewhere, "ada")).status).toBe(403)
    expect((await send("POST", "", elsewhere, "anon")).status).toBe(403)
    expect((await send("POST", "", { target: inv1 }, "ada")).status).toBe(201)
    // The app's own code chose the address, so it can. Nobody changes where that link goes.
    const { link } = await api.create({ target: docs }, as("ada"))
    expect((await send("PATCH", `/${link.id}`, elsewhere, "ada")).status).toBe(403)
    expect((await send("PATCH", `/${link.id}`, { enabled: false }, "ada")).status).toBe(200)
    expect((await api.get({ linkId: link.id })).link.target).toEqual({ type: "url", ...docs })
  })

  it("allows server code any URL but unsafe schemes without validateUrl", async () => {
    const { api, as } = setup({ validateUrl: undefined })
    for (const url of ["mailto:ada@acme.test", "myapp://open/inv-1", "ftp://files.test/a"]) {
      expect((await api.create({ target: { url } }, as("ada"))).link.target).toEqual({ type: "url", url })
    }
    await expectCode(api.create({ target: { url: "vbscript:x" } }, as("ada")), "INVALID_INPUT")
    await expectCode(api.create({ target: { url: "file:///etc/passwd" } }, as("ada")), "INVALID_INPUT")
    await expectCode(
      api.create({ target: { url: `https://docs.test/${"a".repeat(2048)}` } }, as("ada")),
      "INVALID_INPUT"
    )
  })

  it("links to records the actor can see and may share", async () => {
    const { api, as } = setup()
    const { link } = await api.create({ target: inv1 }, as("bob"))
    expect(link.target).toEqual({ type: "subject", ...inv1 })
    await expectCode(api.create({ target: inv1 }, as("gus")), "NOT_FOUND")
    await expectCode(
      api.create({ target: { subjectType: "invoice", subjectId: "inv-locked" } }, as("ada")),
      "FORBIDDEN"
    )
    await expectCode(
      api.create({ target: { subjectType: "order" as "page", subjectId: "o-1" } }, as("ada")),
      "INVALID_INPUT"
    )
    // A page belongs to no organization, so anyone's organization may link to it.
    const { link: page } = await api.create({ target: { subjectType: "page", subjectId: "intro" } }, as("gus"))
    expect(page.owner).toEqual({ type: "org", id: "globex" })
  })

  it("takes a custom code, refusing malformed ones and ones that are taken", async () => {
    const { api, as } = setup()
    expect((await api.create({ target: docs, code: "spring-sale" }, as("ada"))).link.code).toBe("spring-sale")
    await expectCode(api.create({ target: docs, code: "spring-sale" }, as("bob")), "TAKEN")
    await expectCode(api.create({ target: docs, code: "Spring sale" }, as("ada")), "INVALID_INPUT")
    // Codes aren't case-sensitive: they're stored in lowercase, so every database compares them alike.
    await expectCode(api.create({ target: docs, code: "Spring-Sale" }, as("bob")), "TAKEN")
    expect((await api.create({ target: docs, code: "Q4-Report" }, as("ada"))).link.code).toBe("q4-report")
  })

  it("refuses an expiry that has passed", async () => {
    const { api, as } = setup()
    await expectCode(api.create({ target: docs, expiresAt: new Date(Date.now() - 1000) }, as("ada")), "INVALID_INPUT")
    const later = tomorrow()
    expect((await api.create({ target: docs, expiresAt: later.toISOString() }, as("ada"))).link.expiresAt).toEqual(
      later
    )
  })

  it("lets links grant access only to records, where the rules allow it, owned by the record's organization", async () => {
    const { api, as } = setup()
    const { link } = await api.create({ target: inv1, grantsView: true }, as("bob"))
    expect([link.grantsView, link.owner]).toEqual([true, { type: "org", id: "acme" }])
    await expectCode(api.create({ target: docs, grantsView: true }, as("ada")), "INVALID_INPUT")
    await expectCode(api.create({ target: inv1, grantsView: true, owner: "user" }, as("cy")), "FORBIDDEN")
    // A member's own link can't open the organization's record to anyone, so it can't outlive their membership.
    await expectCode(api.create({ target: inv1, grantsView: true, owner: "user" }, as("bob")), "INVALID_INPUT")
    await expectCode(
      api.create({ target: { subjectType: "page", subjectId: "intro" }, grantsView: true }, as("ada")),
      "FORBIDDEN"
    )
  })

  it("gives the codes of links that grant access a random part too long to guess", async () => {
    const { api, as } = setup({ codeLength: 6 })
    expect((await api.create({ target: docs }, as("ada"))).link.code).toHaveLength(6)
    expect((await api.create({ target: inv1, grantsView: true }, as("ada"))).link.code).toMatch(/^[a-z0-9]{12}$/)
    // A chosen code keeps its words, and the random part follows them.
    const { link: chosen } = await api.create({ target: inv1, grantsView: true, code: "Invoice-1042" }, as("ada"))
    expect(chosen.code).toMatch(/^invoice-1042-[a-z0-9]{12}$/)
    const { link: longest } = await api.create({ target: inv1, grantsView: true, code: "x".repeat(51) }, as("ada"))
    expect(longest.code).toHaveLength(64)
    await expectCode(api.create({ target: inv1, grantsView: true, code: "x".repeat(52) }, as("ada")), "INVALID_INPUT")
    const long = setup({ codeLength: 16 })
    expect((await long.api.create({ target: inv1, grantsView: true }, long.as("ada"))).link.code).toHaveLength(16)
  })
})

describe("opening a link", () => {
  it("redirects to a URL, temporarily and uncached, and counts the click after the response", async () => {
    const { api, as, open } = setup()
    const { link } = await api.create({ target: docs }, as("ada"))
    const { response, kept } = open(link.code)
    const answer = await response
    expect(answer.status).toBe(302)
    expect(answer.headers.get("location")).toBe("https://docs.test/start")
    expect(answer.headers.get("cache-control")).toBe("private, no-store")
    expect(answer.headers.get("set-cookie")).toBeNull()
    expect(kept).toHaveLength(1)
    await Promise.all(kept)
    const again = open(link.code)
    await again.response
    await Promise.all(again.kept)
    // Codes aren't case-sensitive.
    const upper = open(link.code.toUpperCase())
    expect((await upper.response).status).toBe(302)
    await Promise.all(upper.kept)
    const { link: clicked } = await api.get({ linkId: link.id }, as("ada"))
    expect(clicked.clicks).toBe(3)
    expect(clicked.lastClickedAt).toBeInstanceOf(Date)
  })

  it("counts every click at the same moment, but not HEAD requests", async () => {
    const { api, as, open } = setup()
    const { link } = await api.create({ target: docs }, as("ada"))
    const opened = Array.from({ length: 5 }, () => open(link.code))
    await Promise.all(
      opened.map(async ({ response, kept }) => {
        await response
        await Promise.all(kept)
      })
    )
    const head = open(link.code, { method: "HEAD" })
    expect((await head.response).status).toBe(302)
    expect(head.kept).toHaveLength(0)
    expect((await api.get({ linkId: link.id }, as("ada"))).link.clicks).toBe(5)
  })

  it("sends a record link to the record's page, resolved against the link's address", async () => {
    const { api, as, open } = setup()
    const { link: invoice } = await api.create({ target: inv1 }, as("ada"))
    expect((await open(invoice.code).response).headers.get("location")).toBe("https://app.test/invoices/inv-1")
    const { link: page } = await api.create({ target: { subjectType: "page", subjectId: "intro" } }, as("ada"))
    expect((await open(page.code).response).headers.get("location")).toBe("https://docs.test/pages/intro")
  })

  it("answers 404 for links that don't exist, are off or have expired, without saying which", async () => {
    const { api, as, open, database } = setup()
    const { link: off } = await api.create({ target: docs }, as("ada"))
    await api.update({ linkId: off.id, enabled: false }, as("ada"))
    const { link: expired } = await api.create({ target: docs, expiresAt: tomorrow() }, as("ada"))
    database.sqlite.prepare("UPDATE shortLink SET expiresAt = ? WHERE code = ?").run(Date.now() - 1000, expired.code)
    const bodies = new Set<string>()
    for (const code of ["missing1", off.code, expired.code, "bad%20code"]) {
      const { response, kept } = open(code)
      const answer = await response
      expect(answer.status).toBe(404)
      await Promise.all(kept)
      bodies.add(await answer.text())
    }
    expect(bodies.size).toBe(1)
    const counts = await Promise.all(
      [off, expired].map(async ({ id }) => (await api.get({ linkId: id }, as("ada"))).link.clicks)
    )
    expect(counts).toEqual([0, 0])
  })

  it("lets the app answer links that don't open", async () => {
    const { open } = setup({ notFound: ({ code }) => new Response(`No ${code} here`, { status: 410 }) })
    const answer = await open("missing1").response
    expect(answer.status).toBe(410)
    expect(await answer.text()).toBe("No missing1 here")
  })
})

describe("access through a link", () => {
  const request = (cookie?: string) =>
    new Request("https://app.test/invoices/inv-1", { headers: cookie ? { cookie } : {} })

  it("lets anyone who opened the link see its record, until it's off, expired or removed", async () => {
    const { app, api, as, open } = setup()
    const { link } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    const answer = await open(link.code).response
    const setCookie = answer.headers.get("set-cookie") ?? ""
    expect(setCookie).toContain("HttpOnly")
    expect(setCookie).toContain("SameSite=Lax")
    expect(setCookie).toContain("Secure")
    expect(setCookie).toContain("Path=/")
    expect(setCookie).toContain(`Max-Age=${30 * 24 * 60 * 60}`)
    const cookie = cookieOf(answer)
    expect(cookie).toBe(`better-apps-links=${link.code}`)

    const gus = as("gus").actor
    expect(await app.subjects.canView(null, inv1)).toBe(false)
    expect(await app.subjects.canView(null, inv1, { request: request() })).toBe(false)
    expect(await app.subjects.canView(null, inv1, { request: request(cookie) })).toBe(true)
    expect(await app.subjects.canView(gus, inv1, { request: request(cookie) })).toBe(true)
    expect(await app.subjects.canView(gus, inv1)).toBe(false)
    // Only the linked record.
    expect(await app.subjects.canView(null, { ...inv1, subjectId: "inv-2" }, { request: request(cookie) })).toBe(false)

    await api.update({ linkId: link.id, enabled: false }, as("ada"))
    expect(await app.subjects.canView(null, inv1, { request: request(cookie) })).toBe(false)
    await api.update({ linkId: link.id, enabled: true }, as("ada"))
    expect(await app.subjects.canView(null, inv1, { request: request(cookie) })).toBe(true)
    await api.remove({ linkId: link.id }, as("ada"))
    expect(await app.subjects.canView(null, inv1, { request: request(cookie) })).toBe(false)
  })

  it("grants nothing through links that don't grant access, have expired, or whose record moved", async () => {
    const { app, api, as, database } = setup()
    const { link: plain } = await api.create({ target: inv1 }, as("ada"))
    const { link: expired } = await api.create({ target: inv1, grantsView: true, expiresAt: tomorrow() }, as("ada"))
    database.sqlite.prepare("UPDATE shortLink SET expiresAt = ? WHERE code = ?").run(Date.now() - 1000, expired.code)
    const cookie = `better-apps-links=${plain.code}.${expired.code}`
    expect(await app.subjects.canView(null, inv1, { request: request(cookie) })).toBe(false)

    const { link: moving } = await api.create({ target: { ...inv1, subjectId: "inv-2" }, grantsView: true }, as("ada"))
    const movingRef = { subjectType: "invoice", subjectId: "inv-2" }
    const holder = request(`better-apps-links=${moving.code}`)
    expect(await app.subjects.canView(null, movingRef, { request: holder })).toBe(true)
    invoices.set("inv-2", { orgId: "globex" })
    try {
      expect(
        await app.subjects.canView(null, movingRef, { request: request(`better-apps-links=${moving.code}`) })
      ).toBe(false)
    } finally {
      invoices.set("inv-2", { orgId: "acme" })
    }
  })

  it("keeps the last 20 links opened in the cookie, without repeats, and isn't Secure over http", async () => {
    const { app, api, as } = setup()
    const { link } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    const held = Array.from({ length: 25 }, (_, index) => `code${String(index).padStart(4, "0")}`)
    const answer = await app.handler(
      new Request(`http://app.test/s/${link.code}`, {
        headers: { cookie: `theme=dark; better-apps-links=${[...held, link.code].join(".")}` }
      })
    )
    const codes = cookieOf(answer).split("=")[1]?.split(".") ?? []
    expect(codes).toHaveLength(20)
    expect(codes.at(-1)).toBe(link.code)
    expect(codes.filter((code) => code === link.code)).toHaveLength(1)
    expect(answer.headers.get("set-cookie")).not.toContain("Secure")
  })

  it("shares a record once for each working link to it, with anyone who has one", async () => {
    const { app, api, as } = setup()
    const create = async (subjectId: string) =>
      (await api.create({ target: { subjectType: "invoice", subjectId }, grantsView: true }, as("ada"))).link
    const [first, second, elsewhere] = [await create("inv-1"), await create("inv-1"), await create("inv-2")]
    const holder = request(`better-apps-links=${[first.code, elsewhere.code, second.code].join(".")}`)
    const share = { metadata: null, person: null }
    // The guest's cookie names who they are, and a link's doesn't.
    expect(await app.subjects.getVisitor(inv1, { actor: null, request: holder })).toEqual({
      shares: [share, share],
      author: null
    })
    await api.update({ linkId: first.id, enabled: false }, as("ada"))
    expect((await app.subjects.getVisitor(inv1, { actor: null, request: holder })).shares).toEqual([share])
    await api.update({ linkId: second.id, enabled: false }, as("ada"))
    expect(await app.subjects.getVisitor(inv1, { actor: null, request: holder })).toEqual({ shares: [], author: null })
    expect(await app.subjects.canView(null, inv1, { request: holder })).toBe(false)
  })

  it("reads every request's links in one query, and none for requests without the cookie", async () => {
    const { app, api, as } = setup()
    const { link: first } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    const { link: second } = await api.create(
      { target: { subjectType: "invoice", subjectId: "inv-2" }, grantsView: true },
      as("ada")
    )
    const reads = vi.spyOn(app.db, "findMany")
    const holder = (code: string) => request(`better-apps-links=${code}`)
    const allowed = await app.subjects.canViewMany([
      { actor: null, ...inv1, request: holder(first.code) },
      { actor: null, subjectType: "invoice", subjectId: "inv-2", request: holder(second.code) },
      { actor: null, ...inv1, request: holder(second.code) }
    ])
    expect(allowed).toEqual([true, true, false])
    expect(reads.mock.calls.filter(([query]) => query.model === "shortLink")).toHaveLength(1)
    reads.mockClear()
    expect(await app.subjects.canView(null, inv1, { request: request("theme=dark") })).toBe(false)
    expect(reads.mock.calls.filter(([query]) => query.model === "shortLink")).toHaveLength(0)
    reads.mockRestore()
  })

  it("reads many viewers' links by record when that takes fewer queries, and by code past 90 codes otherwise", async () => {
    const { app, api, as } = setup()
    const { link } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    const reads = vi.spyOn(app.db, "findMany")
    const linkReads = () => reads.mock.calls.filter(([query]) => query.model === "shortLink").length
    // Five viewers of one record, with 20 codes each: 100 codes, but one record.
    const viewers = Array.from({ length: 5 }, (_, viewer) => {
      const codes = Array.from({ length: 20 }, (_, index) => `other-${viewer}-${index}`)
      return request(
        `better-apps-links=${[...codes.slice(viewer === 0 ? 1 : 0), ...(viewer === 0 ? [link.code] : [])].join(".")}`
      )
    })
    expect(
      await app.subjects.canViewMany(viewers.map((holder) => ({ actor: null, ...inv1, request: holder })))
    ).toEqual([true, false, false, false, false])
    expect(linkReads()).toBe(1)

    // 92 records, each with its own code: two queries either way, so by code, across the 90-code boundary.
    reads.mockClear()
    const checks = Array.from({ length: 91 }, (_, index) => ({
      actor: null,
      subjectType: "invoice",
      subjectId: `missing-${index}`,
      request: request(`better-apps-links=missing-${index}`)
    }))
    const holder = request(`better-apps-links=${link.code}`)
    const allowed = await app.subjects.canViewMany([...checks, { actor: null, ...inv1, request: holder }])
    expect(allowed.filter(Boolean)).toHaveLength(1)
    expect(allowed.at(-1)).toBe(true)
    expect(
      reads.mock.calls.filter(([query]) => query.model === "shortLink" && query.where?.[0]?.field === "code")
    ).toHaveLength(2)
    reads.mockRestore()
  })

  it("reads the links again for each check, so a request reused by a live connection sees changes at once", async () => {
    const { app, api, as } = setup()
    const { link } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    const holder = request(`better-apps-links=${link.code}`)
    expect(await app.subjects.canView(null, inv1, { request: holder })).toBe(true)
    await api.update({ linkId: link.id, enabled: false })
    expect(await app.subjects.canView(null, inv1, { request: holder })).toBe(false)
  })

  it("grants through a link outside any organization only while its maker could still make it", async () => {
    const { app, api, as, database } = setup()
    const document = { subjectType: "document", subjectId: "doc-1" } as const
    const { link } = await api.create({ target: document, grantsView: true }, as("solo"))
    expect(link.owner).toEqual({ type: "user", id: "solo" })
    const held = async () =>
      app.subjects.canView(null, document, { request: request(`better-apps-links=${link.code}`) })
    expect(await held()).toBe(true)
    try {
      // `canShare` no longer allows a link that lets people in.
      documents.set("doc-1", { viewers: ["solo"], shareable: false })
      expect(await held()).toBe(false)
      // Its maker can't share it any more.
      documents.set("doc-1", { viewers: ["solo"], locked: true })
      expect(await held()).toBe(false)
      // Its maker can't see the document any more.
      documents.set("doc-1", { viewers: [] })
      expect(await held()).toBe(false)
    } finally {
      documents.set("doc-1", { viewers: ["solo"] })
    }
    expect(await held()).toBe(true)
    // A maker the identity adapter no longer knows grants nothing.
    database.sqlite.prepare("UPDATE shortLink SET createdBy = 'gone' WHERE code = ?").run(link.code)
    expect(await held()).toBe(false)
  })

  it("checks each maker once per check, and lets other links grant when the identity lookup fails", async () => {
    const { app, api, as, identity, errors } = setup()
    const document = { subjectType: "document", subjectId: "doc-1" } as const
    const { link: loose } = await api.create({ target: document, grantsView: true }, as("solo"))
    const { link: org } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    const cookie = `better-apps-links=${loose.code}.${org.code}`
    const lookups = vi.spyOn(identity, "getActorsFor")
    const holder = request(cookie)
    // Two checks of the record in one call, which asks the grant once.
    const twice = [document, document].map((ref) => ({ actor: null, ...ref, request: holder }))
    expect(await app.subjects.canViewMany(twice)).toEqual([true, true])
    expect(lookups).toHaveBeenCalledTimes(1)

    const down = new Error("The identity service is down.")
    lookups.mockRejectedValue(down)
    // Both checks carry one request, so they're asked of the grant together.
    const shared = request(cookie)
    const checks = [document, inv1].map((ref) => ({ actor: null, ...ref, request: shared }))
    try {
      expect(await app.subjects.canViewMany(checks)).toEqual([false, true])
      // The failure goes to the app's onError, rather than links quietly stopping granting.
      expect(errors).toEqual([{ error: down, context: { feature: "shortLinks" } }])
    } finally {
      lookups.mockRestore()
    }
  })

  it("ends at once for a subject type that no longer says who can share", async () => {
    const invoice: LinkRules = { ...options.subjects.invoice }
    const { app, api, as, open } = setup({ subjects: { invoice } })
    const { link } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    const cookie = cookieOf(await open(link.code).response)
    expect(await app.subjects.canView(null, inv1, { request: request(cookie) })).toBe(true)
    delete invoice.canShare
    expect(await app.subjects.canView(null, inv1, { request: request(cookie) })).toBe(false)
  })

  it("checks a link that grants access again when it's turned back on or given longer", async () => {
    const { app, api, as, send } = setup()
    const inv2 = { ...inv1, subjectId: "inv-2" }
    const soon = tomorrow()
    const { link } = await api.create({ target: inv2, grantsView: true, expiresAt: soon }, as("ada"))
    invoices.set("inv-2", { orgId: "acme", locked: true })
    try {
      // The record can't be shared any more, so the link's expiry can't be pushed back, nor the link turned back on.
      const later = new Date(soon.getTime() + 60_000)
      await expectCode(api.update({ linkId: link.id, expiresAt: later }, as("ada")), "FORBIDDEN")
      await expectCode(api.update({ linkId: link.id, expiresAt: null }, as("ada")), "FORBIDDEN")
      const sooner = new Date(soon.getTime() - 60_000)
      expect((await api.update({ linkId: link.id, expiresAt: sooner }, as("ada"))).link.expiresAt).toEqual(sooner)
      await api.update({ linkId: link.id, enabled: false }, as("ada"))
      await expectCode(api.update({ linkId: link.id, enabled: true }, as("ada")), "FORBIDDEN")
      // Giving up its access is never refused.
      expect((await api.update({ linkId: link.id, grantsView: false }, as("ada"))).link.grantsView).toBe(false)
      expect((await api.update({ linkId: link.id, enabled: true }, as("ada"))).link.enabled).toBe(true)
    } finally {
      invoices.set("inv-2", { orgId: "acme" })
    }
    // Trusted server code may turn a link back on.
    const { link: other } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    await api.update({ linkId: other.id, enabled: false }, as("ada"))
    expect((await api.update({ linkId: other.id, enabled: true })).link.enabled).toBe(true)
    expect(await app.subjects.canView(null, inv1, { request: request(`better-apps-links=${other.code}`) })).toBe(true)
    // Access can't be turned on for an existing link: a link that grants it is made that way.
    expect((await send("PATCH", `/${link.id}`, { grantsView: true }, "ada")).status).toBe(400)
  })

  it("sets the cookie for the configured domain, and refuses links whose record is on a host the cookie misses", async () => {
    const elsewhere: LinkRules = {
      ...options.subjects.invoice,
      url: ({ subjectId }) => `https://app.example.test/invoices/${subjectId}`
    }
    const split = setup({ subjects: { invoice: elsewhere }, baseUrl: "https://go.example.test" })
    await expectCode(split.api.create({ target: inv1, grantsView: true }, split.as("ada")), "INVALID_INPUT")
    // A link that doesn't grant access has no cookie to deliver.
    expect((await split.api.create({ target: inv1 }, split.as("ada"))).link.grantsView).toBe(false)

    const shared = setup({
      subjects: { invoice: elsewhere },
      baseUrl: "https://go.example.test",
      cookie: { domain: "example.test" }
    })
    const { link } = await shared.api.create({ target: inv1, grantsView: true }, shared.as("ada"))
    const answer = await shared.app.handler(new Request(`https://go.example.test/s/${link.code}`))
    expect(answer.headers.get("location")).toBe("https://app.example.test/invoices/inv-1")
    expect(answer.headers.get("set-cookie")).toContain("; Domain=example.test;")
  })
})

describe("managing links", () => {
  it("lists the caller's own links, and every link made in an organization they manage, newest first", async () => {
    const { api, as } = setup()
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 9, 9, minute))
    const { link: mine } = await api.create({ target: docs, owner: "user" }, { ...as("cy"), createdAt: at(1) })
    const orgs = []
    for (let minute = 2; minute < 7; minute += 1) {
      orgs.push((await api.create({ target: inv1 }, { ...as("bob"), createdAt: at(minute) })).link)
    }
    const { link: bobs } = await api.create({ target: docs, owner: "user" }, { ...as("bob"), createdAt: at(7) })
    await api.create({ target: docs }, { ...as("gus"), createdAt: at(8) })

    // Ada manages Acme's links, so sees members' own links made there too.
    const all = [bobs, ...[...orgs].reverse(), mine].map((link) => link.code)
    const first = await api.list({ limit: 4 }, as("ada"))
    expect(first.links.map((link) => link.code)).toEqual(all.slice(0, 4))
    const second = await api.list({ limit: 4, cursor: first.cursor ?? "" }, as("ada"))
    expect(second.links.map((link) => link.code)).toEqual(all.slice(4))
    expect(second.cursor).toBeNull()
    expect((await api.list({ owner: "org" }, as("ada"))).links).toHaveLength(5)

    // Cy manages none of the organization's links, so sees only their own.
    expect((await api.list({}, as("cy"))).links.map((link) => link.code)).toEqual([mine.code])
    expect((await api.list({ owner: "org" }, as("cy"))).links).toEqual([])
    expect((await api.list({ owner: "user" }, as("bob"))).links).toHaveLength(1)
    expect((await api.list({ ...inv1 }, as("bob"))).links).toHaveLength(5)
    expect((await api.list({ ...inv1 }, as("gus"))).links).toEqual([])
  })

  it("keeps listing someone's own links made outside any organization after they join one", async () => {
    const { api, as, identity } = setup()
    const { link: before } = await api.create(
      { target: docs },
      { ...as("solo"), createdAt: new Date(Date.UTC(2026, 10, 9, 9)) }
    )
    const joined = { actor: { ...identity.actor("solo"), orgId: "acme" } }
    const { link: inside } = await api.create(
      { target: docs },
      { ...joined, createdAt: new Date(Date.UTC(2026, 10, 9, 10)) }
    )
    expect(inside.owner).toEqual({ type: "user", id: "solo" })
    const codes = (owner?: "user" | "org") =>
      api.list({ owner }, joined).then((page) => page.links.map((link) => link.code))
    expect(await codes()).toEqual([inside.code, before.code])
    expect(await codes("user")).toEqual([inside.code, before.code])
    expect(await codes("org")).toEqual([])
    // Ada manages Acme's links, but not Solo's from before they joined.
    expect((await api.list({}, as("ada"))).links.map((link) => link.code)).toEqual([inside.code])
  })

  it("lets trusted server code list a record's links, and refuses incomplete filters and cursors", async () => {
    const { api, as, send } = setup()
    await api.create({ target: inv1 }, as("ada"))
    expect((await api.list({ ...inv1 })).links).toHaveLength(1)
    await expectCode(api.list({}), "INVALID_INPUT")
    await expectCode(api.list({ subjectType: "invoice" }, as("ada")), "INVALID_INPUT")
    await expectCode(api.list({ cursor: "nonsense" }, as("ada")), "INVALID_INPUT")
    expect((await send("GET", "")).status).toBe(401)
  })

  it("refuses `actor: null` like a signed-out visitor, and trusts a call that names no one", async () => {
    const { api, as } = setup()
    const {
      link: { id, code }
    } = await api.create({ target: inv1 }, as("ada"))
    const signedOut = { actor: null }
    const days = { from: "2026-11-01", to: "2026-11-02" }
    await expectCode(api.get({ linkId: id }, signedOut), "UNAUTHENTICATED")
    await expectCode(api.list({ ...inv1 }, signedOut), "UNAUTHENTICATED")
    await expectCode(api.update({ linkId: id, enabled: false }, signedOut), "UNAUTHENTICATED")
    await expectCode(api.remove({ linkId: id }, signedOut), "UNAUTHENTICATED")
    await expectCode(api.clicksByDay({ linkId: id, ...days }, signedOut), "UNAUTHENTICATED")
    await expectCode(api.clickTotals({ linkIds: [id], ...days }, signedOut), "UNAUTHENTICATED")
    await expectCode(api.clicksBy({ linkIds: [id], by: "host", ...days }, signedOut), "UNAUTHENTICATED")

    expect((await api.get({ linkId: id })).link).toMatchObject({ code, enabled: true })
    expect((await api.update({ linkId: id, enabled: false })).link.enabled).toBe(false)
    expect((await api.clickTotals({ linkIds: [id], ...days })).links).toEqual([{ id, clicks: 0 }])
    await api.remove({ linkId: id })
    await expectCode(api.get({ linkId: id }), "NOT_FOUND")
  })

  it("lets only a link's managers read, change and remove it", async () => {
    const { api, as, send, identity } = setup()
    const { link: org } = await api.create({ target: docs }, as("ada"))
    const { link: own } = await api.create({ target: docs, owner: "user" }, as("cy"))
    const { link: solos } = await api.create({ target: docs }, as("solo"))
    expect((await api.get({ linkId: org.id }, as("bob"))).link.code).toBe(org.code)
    await expectCode(api.get({ linkId: org.id }, as("cy")), "NOT_FOUND")
    await expectCode(api.get({ linkId: org.id }, as("gus")), "NOT_FOUND")
    expect((await api.get({ linkId: own.id }, as("cy"))).link.code).toBe(own.code)
    expect((await api.get({ linkId: own.id })).link.code).toBe(own.code)
    await expectCode(api.update({ linkId: org.id, enabled: false }, as("gus")), "NOT_FOUND")
    await expectCode(api.get({ linkId: solos.id }, as("ada")), "NOT_FOUND")
    expect((await send("GET", `/${org.id}`)).status).toBe(401)

    // The organization's managers manage links its members made in it, such as after a member leaves.
    expect((await api.update({ linkId: own.id, enabled: false }, as("ada"))).link.enabled).toBe(false)
    await expectCode(api.remove({ linkId: own.id }, as("gus")), "NOT_FOUND")
    // Someone who left the organization no longer manages its links.
    const departed = { actor: { ...identity.actor("ada"), orgId: "globex" } }
    await expectCode(api.update({ linkId: org.id, enabled: false }, departed), "NOT_FOUND")
    // Nor do links they made for themselves there, so the organization's decisions stand.
    const cyLeft = { actor: { ...identity.actor("cy"), orgId: null } }
    await expectCode(api.update({ linkId: own.id, enabled: true }, cyLeft), "NOT_FOUND")
    await expectCode(api.remove({ linkId: own.id }, cyLeft), "NOT_FOUND")
    await api.remove({ linkId: own.id }, as("bob"))
    await expectCode(api.get({ linkId: own.id }, as("bob")), "NOT_FOUND")
  })

  it("is managed by its maker, and by owners and admins unless the app says who", async () => {
    const { api, as, identity } = setup({ canManage: undefined })
    const { link } = await api.create({ target: inv1 }, as("cy"))
    await expectCode(api.get({ linkId: link.id }, as("bob")), "NOT_FOUND")
    expect((await api.list({}, as("bob"))).links).toEqual([])
    expect((await api.get({ linkId: link.id }, as("cy"))).link.id).toBe(link.id)
    expect((await api.get({ linkId: link.id }, as("ada"))).link.id).toBe(link.id)
    const owner = { actor: { ...identity.actor("bob"), roles: ["owner"] } }
    expect((await api.list({}, owner)).links.map(({ id }) => id)).toEqual([link.id])
  })

  it("can have managers for one record's links and not for another's", async () => {
    const { api, as } = setup({ canManage: ({ subject }) => subject?.subjectId === "inv-1" })
    const { link: open } = await api.create({ target: inv1 }, as("ada"))
    const { link: closed } = await api.create({ target: { ...inv1, subjectId: "inv-2" } }, as("ada"))
    expect((await api.list({ ...inv1 }, as("cy"))).links.map(({ id }) => id)).toEqual([open.id])
    expect((await api.update({ linkId: open.id, enabled: false }, as("cy"))).link.enabled).toBe(false)
    expect((await api.list({ ...inv1, subjectId: "inv-2" }, as("cy"))).links).toEqual([])
    await expectCode(api.update({ linkId: closed.id, enabled: false }, as("cy")), "NOT_FOUND")
    // Managing one record's links isn't managing them all, or making the organization's links to other sites.
    expect((await api.list({}, as("cy"))).links).toEqual([])
    await expectCode(api.create({ target: docs, owner: "org" }, as("cy")), "FORBIDDEN")
  })

  it("changes a link's URL, state and expiry, and turns access off, checking each like create", async () => {
    const { api, as, events } = setup({ validateUrl: ({ url }) => url.hostname === "docs.test" })
    const { link } = await api.create({ target: docs }, as("ada"))
    const { link: moved } = await api.update({ linkId: link.id, target: { url: "https://docs.test/next" } }, as("bob"))
    expect(moved.target).toEqual({ type: "url", url: "https://docs.test/next" })
    await expectCode(api.update({ linkId: link.id, target: { url: "https://evil.test/" } }, as("ada")), "INVALID_INPUT")
    const later = tomorrow()
    expect((await api.update({ linkId: link.id, expiresAt: later }, as("ada"))).link.expiresAt).toEqual(later)
    expect((await api.update({ linkId: link.id, expiresAt: null }, as("ada"))).link.expiresAt).toBeNull()
    await expectCode(api.update({ linkId: link.id, expiresAt: new Date(0) }, as("ada")), "INVALID_INPUT")
    expect((await api.update({ linkId: link.id, enabled: false }, as("ada"))).link.enabled).toBe(false)
    const changed = () => events("link.updated").map(({ data }) => (data as { changed: string[] }).changed)
    expect(changed()).toEqual([["target"], ["expiresAt"], ["expiresAt"], ["enabled"]])

    const { link: record } = await api.create({ target: inv1, grantsView: true }, as("ada"))
    await expectCode(
      api.update({ linkId: record.id, target: { url: "https://docs.test/" } }, as("ada")),
      "INVALID_INPUT"
    )
    // What it had already isn't among what changed.
    const more = { grantsView: false, enabled: true, metadata: { canComment: true } } as const
    expect((await api.update({ linkId: record.id, ...more }, as("ada"))).link.grantsView).toBe(false)
    expect(changed().at(-1)).toEqual(["grantsView", "metadata"])
  })

  it("removes a link once, and its code is free again", async () => {
    const { api, as, events } = setup()
    const { link } = await api.create({ target: docs, code: "reuse-me" }, as("ada"))
    await api.remove({ linkId: link.id }, as("ada"))
    await expectCode(api.remove({ linkId: link.id }, as("ada")), "NOT_FOUND")
    expect(events("link.removed")[0]?.data).toMatchObject({ link: { code: "reuse-me" } })
    expect((await api.create({ target: docs, code: "reuse-me" }, as("bob"))).link.code).toBe("reuse-me")
  })

  it("answers NOT_FOUND for a link that someone else removed meanwhile", async () => {
    const { app, api, as } = setup()
    const { link } = await api.create({ target: docs }, as("ada"))
    const batch = app.db.batch.bind(app.db)
    vi.spyOn(app.db, "batch").mockImplementationOnce(async (operations) => {
      await api.remove({ linkId: link.id }, as("bob"))
      return batch(operations)
    })
    await expect(api.remove({ linkId: link.id }, as("ada"))).rejects.toMatchObject({ code: "NOT_FOUND" })
  })
})

describe("cleanup", () => {
  it("removes a record's links, and a person's or an organization's, from server code only", async () => {
    const { api, as, send, events, database } = setup()
    await api.create({ target: inv1 }, as("ada"))
    await api.create({ target: inv1, owner: "user" }, as("cy"))
    await api.create({ target: docs, owner: "user" }, as("cy"))
    await api.create({ target: docs }, as("gus"))
    expect((await send("POST", "/removeSubject", inv1, "ada")).status).toBe(405)
    expect(await api.removeSubject(inv1)).toEqual({ removed: 2 })
    expect(events("subject.removed")[0]?.data).toEqual(inv1)
    expect(await api.removeOwner({ owner: { type: "user", id: "cy" } })).toEqual({ removed: 1 })
    expect(await api.removeOwner({ owner: { type: "org", id: "globex" } })).toEqual({ removed: 1 })
    expect(events("owner.removed").map((event) => event.data)).toEqual([
      { owner: { type: "user", id: "cy" } },
      { owner: { type: "org", id: "globex" } }
    ])
    expect(database.sqlite.prepare(`SELECT COUNT(*) AS count FROM shortLink`).get()).toEqual({ count: 0 })
    expect(linkModel).toBe("shortLink")
  })
})
