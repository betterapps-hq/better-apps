// Who a link lets in, the app's own data on it, links for one person, and links the server makes for itself.
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { cookiesOf, documents, expectCode, invoices, options, setup, type UserId } from "../test/app.js"
import type { LinkHosts, LinkRules, ShortLink } from "./index.js"

const inv1 = { subjectType: "invoice", subjectId: "inv-1" } as const
const doc1 = { subjectType: "document", subjectId: "doc-1" } as const
const docs = { url: "https://docs.test/start" }
const sam = { email: " Sam@Client.example", name: "Sam Reyes " }
const samsShare = { id: "sam@client.example", name: "Sam Reyes", email: "sam@client.example" }
const baseUrl = "https://app.test"

type App = ReturnType<typeof setup>

const withCookie = (cookie: string) => new Request("https://app.test/invoices/inv-1", { headers: { cookie } })

/** The request of a browser that opened these links, in order, and kept the cookies they set. */
async function opened(t: App, ...links: { code: string }[]): Promise<Request> {
  const jar = new Map<string, string>()
  const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ")
  for (const { code } of links) {
    const { response, kept } = t.open(code, { cookie: cookie() })
    for (const pair of cookiesOf(await response)) {
      jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1))
    }
    await Promise.all(kept)
  }
  return withCookie(cookie())
}

/** Who's visiting invoice 1, and what's shared with them. */
const visiting = async (t: App, request: Request, userId?: UserId) =>
  t.app.subjects.getVisitor(inv1, { actor: userId ? t.as(userId).actor : null, request })

const linkFrom = async (response: Response) => ((await response.json()) as { link: ShortLink }).link

afterEach(() => {
  vi.useRealTimers()
})

describe("who can share", () => {
  it("can share with someone who has the longest email address there is", async () => {
    const { api, as } = setup()
    const email = `${"a".repeat(64)}@${"b".repeat(61)}.${"c".repeat(61)}.${"d".repeat(60)}.test`
    expect(email).toHaveLength(254)
    const { link } = await api.create(
      { target: inv1, grantsView: true, signIn: true, for: { email, name: "Sam" } },
      as("ada")
    )
    expect(link.for).toEqual({ email, name: "Sam" })
  })

  it("hears what a link would let people do, and refuses by it", async () => {
    const canShare = vi.fn<NonNullable<LinkRules["canShare"]>>(({ link }) => link.metadata?.canEdit !== true)
    const invoice = { ...options.subjects.invoice, canShare }
    const { api, as } = setup({ subjects: { ...options.subjects, invoice } })
    await api.create({ target: inv1, grantsView: true, signIn: true, for: sam, metadata: { due: 1 } }, as("ada"))
    expect(canShare).toHaveBeenCalledExactlyOnceWith({
      actor: as("ada").actor,
      ...inv1,
      link: { grantsView: true, metadata: { due: 1 }, for: { email: samsShare.email, name: "Sam Reyes" }, signIn: true }
    })
    await expectCode(
      api.create({ target: inv1, grantsView: true, metadata: { canEdit: true } }, as("ada")),
      "FORBIDDEN"
    )
  })

  it("is nobody without canShare, besides plain links and the server's own", async () => {
    const invoice: LinkRules = {
      url: options.subjects.invoice.url,
      metadata: options.subjects.invoice.metadata
    }
    const { api, as, send } = setup({ subjects: { invoice } })
    const refused = [
      { target: inv1, grantsView: true },
      { target: inv1, grantsView: true, signIn: true },
      { target: inv1, metadata: { canComment: true } }
    ]
    const statuses = await Promise.all(refused.map(async (input) => (await send("POST", "", input, "ada")).status))
    expect(statuses).toEqual([403, 403, 403])
    await expectCode(api.create({ target: inv1, grantsView: true }, as("ada")), "FORBIDDEN")
    expect((await send("POST", "", { target: inv1 }, "ada")).status).toBe(201)
    expect((await api.create({ target: inv1, grantsView: true })).link.grantsView).toBe(true)
  })
})

describe("a link's metadata", () => {
  it("is what the app stored on it, handed back with the link's share and events", async () => {
    const t = setup()
    const metadata = { canComment: true }
    const { link } = await t.api.create({ target: inv1, grantsView: true, metadata }, t.as("ada"))
    expect(link.metadata).toEqual(metadata)
    expect((await visiting(t, await opened(t, link))).shares).toEqual([{ metadata, person: null }])
    await t.app.deliverEvents()
    expect(t.events("link.granted")[0]?.data).toMatchObject({ metadata })
    // Changing it counts for the next request, for everyone who has the link.
    const request = await opened(t, link)
    await t.api.update({ linkId: link.id, metadata: { canComment: false } }, t.as("ada"))
    expect((await visiting(t, request)).shares).toEqual([{ metadata: { canComment: false }, person: null }])
    expect((await t.api.update({ linkId: link.id, metadata: null }, t.as("ada"))).link.metadata).toBeNull()
  })

  it("comes from browsers only as the record type's schema allows, and from the server as it is", async () => {
    const { api, as, send } = setup()
    const create = (metadata: unknown, target: unknown = inv1) => send("POST", "", { target, metadata }, "ada")
    const link = await linkFrom(await create({ canComment: true, canEdit: true }))
    // The schema has no `canEdit`, so it isn't kept.
    expect(link.metadata).toEqual({ canComment: true })
    expect((await create({ canComment: "yes" })).status).toBe(400)
    expect((await create({ canComment: true }, docs)).status).toBe(403)
    expect((await create({ canComment: true }, { subjectType: "page", subjectId: "intro" })).status).toBe(403)
    expect((await send("PATCH", `/${link.id}`, { metadata: { canComment: 1 } }, "ada")).status).toBe(400)

    const { link: campaign } = await api.create({ target: docs, metadata: { campaign: "spring" } }, as("ada"))
    expect(campaign.metadata).toEqual({ campaign: "spring" })
    expect((await send("PATCH", `/${campaign.id}`, { metadata: { campaign: "fall" } }, "ada")).status).toBe(403)
    expect((await api.create({ target: inv1, metadata: { canEdit: true } }, as("ada"))).link.metadata).toEqual({
      canEdit: true
    })
    await expectCode(api.create({ target: docs, metadata: { note: "x".repeat(4096) } }, as("ada")), "INVALID_INPUT")
  })

  it("asks canShare again when it changes, about the link as it would be", async () => {
    const invoice: LinkRules = {
      ...options.subjects.invoice,
      canShare: ({ actor, link }) => link.metadata?.canComment !== true || actor.roles.includes("admin")
    }
    const { api, as, send } = setup({ subjects: { invoice } })
    const { link } = await api.create({ target: inv1, grantsView: true }, as("bob"))
    const change = { metadata: { canComment: true } }
    expect((await send("PATCH", `/${link.id}`, change, "bob")).status).toBe(403)
    expect((await api.get({ linkId: link.id }, as("bob"))).link.metadata).toBeNull()
    expect((await send("PATCH", `/${link.id}`, change, "ada")).status).toBe(200)
  })
})

describe("a link that waits for sign-in", () => {
  it("gives nothing until someone signs in, and never to an anonymous user", async () => {
    const t = setup()
    const { link } = await t.api.create({ target: inv1, grantsView: true, signIn: true }, t.as("ada"))
    expect(link).toMatchObject({ signIn: true, for: null })
    const request = await opened(t, link)
    // It doesn't make a guest of a visitor it hasn't let in.
    expect(request.headers.get("cookie")).toBe(`better-apps-links=${link.code}`)
    expect(await visiting(t, request)).toEqual({ shares: [], author: null })
    expect((await visiting(t, request, "anon")).shares).toEqual([])
    expect((await visiting(t, request, "gus")).shares).toEqual([{ metadata: null, person: null }])
    expect(await t.app.subjects.canView(null, inv1, { request })).toBe(false)
    expect(await t.app.subjects.canView(t.as("gus").actor, inv1, { request })).toBe(true)
  })

  it("lets in only the person it's for, by an address their provider checked", async () => {
    const t = setup()
    const { link } = await t.api.create({ target: inv1, grantsView: true, signIn: true, for: sam }, t.as("ada"))
    // Whoever has the code still has to sign in, so it's no secret from the team.
    expect(link.for).toEqual({ email: samsShare.email, name: "Sam Reyes" })
    expect((await t.api.get({ linkId: link.id }, t.as("bob"))).link.code).toBe(link.code)
    const request = await opened(t, link)
    const sharesFor = async (userId?: UserId) => (await visiting(t, request, userId)).shares
    expect(await sharesFor()).toEqual([])
    // Uma signed up with Sam's address, and nobody checked it.
    expect(await sharesFor("uma")).toEqual([])
    expect(await sharesFor("gus")).toEqual([])
    expect(await visiting(t, request, "sam")).toEqual({
      shares: [{ metadata: null, person: samsShare }],
      author: { type: "user", userId: "sam" }
    })
  })

  it("looks users up only for links that name someone, once a batch, and lets nobody in by them when that fails", async () => {
    const t = setup()
    const { link: anyones } = await t.api.create({ target: inv1, grantsView: true, signIn: true }, t.as("ada"))
    const { link: sams } = await t.api.create({ target: inv1, grantsView: true, signIn: true, for: sam }, t.as("ada"))
    const lookups = vi.spyOn(t.identity, "getUsers")
    const actor = t.as("sam").actor
    await visiting(t, await opened(t, anyones), "sam")
    expect(lookups).not.toHaveBeenCalled()
    const requests = [await opened(t, anyones, sams), await opened(t, sams)]
    const check = async () => t.app.subjects.getVisitors(requests.map((request) => ({ ...inv1, actor, request })))
    expect((await check()).map(({ shares }) => shares.length)).toEqual([2, 1])
    expect(lookups).toHaveBeenCalledExactlyOnceWith(["sam"])
    lookups.mockRejectedValue(new Error("The identity service is down."))
    expect((await check()).map(({ shares }) => shares.length)).toEqual([1, 0])
    expect(t.errors).toHaveLength(1)
    lookups.mockRestore()
  })

  it("needs a link that lets people in, and for a person, an app that can check addresses", async () => {
    const t = setup()
    await expectCode(t.api.create({ target: inv1, signIn: true }, t.as("ada")), "INVALID_INPUT")
    await expectCode(t.api.create({ target: inv1, for: sam }, t.as("ada")), "INVALID_INPUT")
    await expectCode(t.api.create({ target: docs, grantsView: true, signIn: true }, t.as("ada")), "INVALID_INPUT")
    const link = { target: inv1, grantsView: true, signIn: true }
    await expectCode(t.api.create({ ...link, for: { email: "sam", name: "Sam" } }, t.as("ada")), "INVALID_INPUT")
    await expectCode(t.api.create({ ...link, for: { ...sam, name: " " } }, t.as("ada")), "INVALID_INPUT")
    const { getUsers } = t.identity
    delete t.identity.getUsers
    await expectCode(t.api.create({ ...link, for: sam }, t.as("ada")), "INVALID_INPUT")
    expect((await t.api.create(link, t.as("ada"))).link.signIn).toBe(true)
    t.identity.getUsers = getUsers
  })

  it("tells a page when it's what stands between a visitor and the record", async () => {
    const t = setup()
    const { link: sams } = await t.api.create({ target: inv1, grantsView: true, signIn: true, for: sam }, t.as("ada"))
    const { link: anyones } = await t.api.create({ target: inv1, grantsView: true, signIn: true }, t.as("ada"))
    const needs = async (request: Request, userId?: UserId) => {
      const headers = new Headers({ ...Object.fromEntries(request.headers), ...(userId && t.identity.headers(userId)) })
      return (await t.api.needsSignIn(inv1, { request: new Request(request.url, { headers }) })).needsSignIn
    }
    const holder = await opened(t, sams)
    expect(await needs(holder)).toBe(true)
    // Still `true` once they've signed in as someone else, or with an address nobody checked.
    expect(await needs(holder, "uma")).toBe(true)
    expect(await needs(holder, "sam")).toBe(false)
    expect(await needs(await opened(t, anyones))).toBe(true)
    expect(await needs(await opened(t, anyones), "uma")).toBe(false)
    const { link: open } = await t.api.create({ target: inv1, grantsView: true }, t.as("ada"))
    expect(await needs(await opened(t, open))).toBe(false)
    expect(await t.api.needsSignIn(inv1)).toEqual({ needsSignIn: false })

    // A lookup that fails isn't an answer.
    const lookups = vi.spyOn(t.identity, "getUsers").mockRejectedValue(new Error("The identity service is down."))
    await expect(needs(holder, "sam")).rejects.toThrow("The identity service is down.")
    lookups.mockRestore()
    // A link that's off is waiting for nobody.
    await t.api.update({ linkId: sams.id, enabled: false })
    expect(await needs(holder)).toBe(false)
  })
})

describe("a link for anyone", () => {
  it("makes its visitor a guest, who stays the same one from link to link", async () => {
    const t = setup()
    const { link: first } = await t.api.create({ target: inv1, grantsView: true }, t.as("ada"))
    const { link: second } = await t.api.create(
      { target: { ...inv1, subjectId: "inv-2" }, grantsView: true },
      t.as("ada")
    )
    const { link: plain } = await t.api.create({ target: inv1 }, t.as("ada"))
    const once = await opened(t, first)
    const { author } = await visiting(t, once)
    expect(author).toEqual({ type: "guest", name: "", id: expect.stringMatching(/^[0-9a-f]{32}$/) as string })
    const both = await opened(t, first, second)
    const again = withCookie(`${once.headers.get("cookie")}`)
    expect((await visiting(t, again)).author).toEqual(author)
    expect((await visiting(t, both)).author).not.toEqual(author)
    const guests = (request: Request) => /better-apps-guest=(\w+)/.exec(request.headers.get("cookie") ?? "")?.[1]
    const answer = await t.open(second.code, { cookie: once.headers.get("cookie") ?? "" }).response
    expect(cookiesOf(answer)).toContain(`better-apps-guest=${guests(once)}`)
    expect(cookiesOf(await t.open(plain.code).response)).toEqual([])
  })

  it("shares the guest's cookie across the configured domain", async () => {
    const t = setup({ baseUrl: "https://app.example.test", cookie: { domain: "example.test" } })
    const { link } = await t.api.create({ target: inv1, grantsView: true }, t.as("ada"))
    const answer = await t.app.handler(new Request(`https://app.example.test/s/${link.code}`))
    expect(answer.headers.getSetCookie()).toHaveLength(2)
    expect(answer.headers.getSetCookie().every((cookie) => cookie.includes("; Domain=example.test;"))).toBe(true)
  })
})

describe("a link for a person who doesn't sign in", () => {
  const forSam = { target: inv1, grantsView: true, for: sam } as const

  it("makes whoever has it that person, with the app's data on it", async () => {
    const t = setup({ baseUrl })
    const { link } = await t.api.create({ ...forSam, metadata: { canApprove: true } }, t.as("ada"))
    expect(link).toMatchObject({ createdBy: "ada", owner: { type: "org", id: "acme" }, signIn: false })
    expect(link.shortUrl).toBe(`https://app.test/s/${link.code}`)
    const request = await opened(t, link)
    // A person needs no guest's cookie to be told apart.
    expect(request.headers.get("cookie")).toBe(`better-apps-links=${link.code}`)
    expect(await visiting(t, request)).toEqual({
      shares: [{ metadata: { canApprove: true }, person: samsShare }],
      author: { type: "external", name: "Sam Reyes", id: samsShare.id }
    })
    // Signing in wins: it lets Gus see the record, and Gus is still Gus.
    expect((await visiting(t, request, "gus")).author).toEqual({ type: "user", userId: "gus" })
  })

  it("is made only by the app's server, on the app's own address", async () => {
    const { api, as, send } = setup({ baseUrl })
    expect((await send("POST", "", forSam, "ada")).status).toBe(403)
    expect((await send("POST", "", { ...forSam, signIn: false }, "ada")).status).toBe(403)
    expect((await send("POST", "", { ...forSam, signIn: true }, "ada")).status).toBe(201)
    const request = new Request("https://app.test/share", { headers: { "x-better-apps-test-user": "ada" } })
    expect((await api.create(forSam, { request })).link.createdBy).toBe("ada")
    // The rules still decide for the member it's made for.
    await expectCode(api.create(forSam, as("cy")), "FORBIDDEN")
    const without = setup()
    await expectCode(without.api.create(forSam, without.as("ada")), "INVALID_INPUT")
  })

  it("keeps its code from every action and event but the one that made it and trusted calls", async () => {
    const t = setup({ baseUrl, source: { param: "ref", grants: true } })
    const { link } = await t.api.create(
      { ...forSam, code: "sam-1042", expiresAt: new Date(Date.now() + 60_000) },
      t.as("ada")
    )
    expect(link.code).toMatch(/^sam-1042-[a-z0-9]{12}$/)
    const answers = [
      (await t.api.get({ linkId: link.id }, t.as("ada"))).link,
      ...(await t.api.list({ ...inv1 }, t.as("ada"))).links,
      ...(await t.api.list({}, t.as("ada"))).links,
      (await t.api.update({ linkId: link.id, enabled: false }, t.as("ada"))).link,
      await linkFrom(await t.send("PATCH", `/${link.id}`, { enabled: true }, "ada")),
      await linkFrom(await t.send("GET", `/${link.id}`, undefined, "ada"))
    ]
    expect(answers).toHaveLength(6)
    for (const answer of answers) {
      expect(answer).toMatchObject({ code: null, shortUrl: null, for: { email: samsShare.email, name: "Sam Reyes" } })
    }
    expect((await t.api.get({ linkId: link.id })).link.code).toBe(link.code)
    expect((await t.api.list({ ...inv1 })).links[0]?.shortUrl).toBe(link.shortUrl)

    // Opening it, after it's turned off too, and every other event about it.
    const { response, kept } = t.open(link.code)
    expect((await response).headers.get("location")).toBe("https://app.test/invoices/inv-1")
    await Promise.all(kept)
    await t.api.update({ linkId: link.id, grantsView: false }, t.as("ada"))
    // It lets nobody in now, and its code still isn't the team's to read.
    expect((await t.api.get({ linkId: link.id }, t.as("ada"))).link.code).toBeNull()
    await t.api.update({ linkId: link.id, enabled: false })
    await Promise.all(t.open(link.code).kept)
    await t.open(link.code).response
    await t.api.remove({ linkId: link.id }, t.as("ada"))
    await t.app.deliverEvents()
    expect(t.events().length).toBeGreaterThan(6)
    expect(JSON.stringify(t.events())).not.toContain(link.code)
    expect(JSON.stringify(t.events())).not.toContain(link.code.slice(-12))
  })

  it("can only be turned off, on again or removed from a browser", async () => {
    const { api, as, send } = setup({ baseUrl })
    const { link } = await api.create(forSam, as("ada"))
    const later = new Date(Date.now() + 60_000)
    const refused = [
      { metadata: { canComment: true } },
      { metadata: null },
      { expiresAt: later },
      { grantsView: false }
    ]
    const statuses = await Promise.all(
      refused.map(async (change) => (await send("PATCH", `/${link.id}`, { enabled: true, ...change }, "ada")).status)
    )
    expect(statuses).toEqual([403, 403, 403, 403])
    // Nothing changes who it's for, or whether they sign in.
    const others = { for: { email: "eve@evil.example", name: "Eve" }, signIn: true }
    expect((await send("PATCH", `/${link.id}`, others, "ada")).status).toBe(400)
    expect((await api.get({ linkId: link.id })).link).toMatchObject({ for: { email: samsShare.email }, signIn: false })
    expect((await send("PATCH", `/${link.id}`, { enabled: false }, "ada")).status).toBe(200)
    expect((await send("PATCH", `/${link.id}`, { enabled: true }, "ada")).status).toBe(200)
    expect((await api.update({ linkId: link.id, metadata: { canComment: true } }, as("ada"))).link.metadata).toEqual({
      canComment: true
    })
    expect((await send("DELETE", `/${link.id}`, undefined, "ada")).status).toBe(204)
  })

  it("makes a browser that opened several the person whose link it opened last", async () => {
    const t = setup({ baseUrl })
    const ann = { email: "ann@client.example", name: "Ann" }
    const [anns, sams] = [
      (await t.api.create({ target: inv1, grantsView: true, for: ann })).link,
      (await t.api.create({ target: inv1, grantsView: true, for: sam })).link
    ]
    const people = async (...links: { code: string }[]) =>
      (await visiting(t, await opened(t, ...links))).shares.map(({ person }) => person?.name)
    expect(await people(anns, sams)).toEqual(["Sam Reyes"])
    expect(await people(sams, anns)).toEqual(["Ann"])
  })

  it("opens on an organization's domain when the record's own page is there", async () => {
    const hosts: LinkHosts = {
      resolve: ({ hostname }) => {
        const orgId = /^(\w+)\.pages\.test$/.exec(hostname)?.[1]
        if (hostname === "app.test") {
          return "app"
        }
        return orgId === undefined ? null : { orgId }
      },
      origin: ({ orgId }) => (orgId === null ? null : `https://${orgId}.pages.test`)
    }
    const at = (host: string) =>
      setup({
        baseUrl,
        hosts,
        subjects: { invoice: { ...options.subjects.invoice, url: ({ subjectId }) => `https://${host}/i/${subjectId}` } }
      })
    const t = at("acme.pages.test")
    const { link } = await t.api.create(forSam, t.as("ada"))
    // It's shared on the app's own address all the same, which sends Sam on.
    expect(link.shortUrl).toBe(`https://app.test/s/${link.code}`)
    const hop = await t.app.handler(new Request(link.shortUrl ?? ""))
    expect([hop.headers.get("location"), hop.headers.getSetCookie()]).toEqual([
      `https://acme.pages.test/s/${link.code}`,
      []
    ])
    const landed = await t.app.handler(new Request(hop.headers.get("location") ?? ""))
    expect(landed.headers.get("location")).toBe("https://acme.pages.test/i/inv-1")
    const request = new Request("https://acme.pages.test/i/inv-1", {
      headers: { cookie: cookiesOf(landed).join("; ") }
    })
    expect((await visiting(t, request)).author).toMatchObject({ type: "external", id: samsShare.id })

    // A page on a host that opens nothing, or another organization's links, could never get the cookie.
    for (const host of ["elsewhere.test", "globex.pages.test"]) {
      const other = at(host)
      await expectCode(other.api.create(forSam, other.as("ada")), "INVALID_INPUT")
    }
  })
})

describe("a link the server makes for itself", () => {
  it("is the record's organization's, whose managers see it and turn it off, and outlives everyone", async () => {
    const t = setup()
    const { link } = await t.api.create({ target: inv1, grantsView: true, metadata: { step: "legal" } })
    expect(link).toMatchObject({ owner: { type: "org", id: "acme" }, orgId: "acme", createdBy: null })
    expect((await visiting(t, await opened(t, link))).shares).toEqual([{ metadata: { step: "legal" }, person: null }])
    expect((await t.api.list({ ...inv1 }, t.as("ada"))).links.map(({ id }) => id)).toEqual([link.id])
    expect((await t.api.list({ ...inv1 }, t.as("cy"))).links).toEqual([])
    await expectCode(t.api.update({ linkId: link.id, enabled: false }, t.as("cy")), "NOT_FOUND")
    expect((await t.api.update({ linkId: link.id, enabled: false }, t.as("ada"))).link.enabled).toBe(false)
    expect((await visiting(t, await opened(t, link))).shares).toEqual([])
    await expectCode(t.api.create({ target: inv1, owner: "org" }), "INVALID_INPUT")
  })

  it("keeps the code of one that lets people in from everyone who couldn't share the record that way", async () => {
    const canShare = vi.fn<NonNullable<LinkRules["canShare"]>>(() => false)
    const invoice = { ...options.subjects.invoice, canShare }
    const t = setup({ subjects: { ...options.subjects, invoice } })
    const { link } = await t.api.create({ target: inv1, grantsView: true })
    const secret = { code: null, shortUrl: null }
    // Ada manages Acme's links, so she sees this one and turns it off, and never where it is.
    expect((await t.api.list({ ...inv1 }, t.as("ada"))).links).toMatchObject([{ id: link.id, ...secret }])
    expect((await t.api.get({ linkId: link.id }, t.as("ada"))).link).toMatchObject(secret)
    expect((await t.api.update({ linkId: link.id, enabled: false }, t.as("ada"))).link).toMatchObject(secret)
    expect([...t.events("link.created"), ...t.events("link.updated")].map(({ data }) => data)).toMatchObject([
      { link: secret },
      { link: secret }
    ])
    expect((await t.api.get({ linkId: link.id })).link.code).toBe(link.code)
    // Someone who could make the same link learns nothing new from it.
    canShare.mockReturnValue(true)
    expect((await t.api.get({ linkId: link.id }, t.as("ada"))).link).toMatchObject({
      code: link.code,
      shortUrl: link.shortUrl
    })
    // One that lets nobody in is no secret.
    canShare.mockReturnValue(false)
    const { link: plain } = await t.api.create({ target: inv1 })
    expect((await t.api.get({ linkId: plain.id }, t.as("ada"))).link.code).toBe(plain.code)
  })

  it("says nothing about one someone can't list, not even in a cursor", async () => {
    const canShare: LinkRules["canShare"] = ({ link }) => link.metadata?.isPrivate !== true
    const t = setup({ subjects: { ...options.subjects, document: { ...options.subjects.document, canShare } } })
    const made: string[] = []
    vi.useFakeTimers({ toFake: ["Date"] })
    for (const isPrivate of [false, true, true, true, false]) {
      vi.advanceTimersByTime(1000)
      made.push((await t.api.create({ target: doc1, metadata: { isPrivate } })).link.id)
    }
    const page = async (cursor?: string) => t.api.list({ ...doc1, limit: 1, cursor }, t.as("solo"))
    const first = await page()
    expect(first.links.map(({ id }) => id)).toEqual([made[4]])
    expect(atob(first.cursor ?? "")).toContain(made[4])
    // The next page reads past the ones Solo can't list.
    const second = await page(first.cursor ?? "")
    expect(second).toMatchObject({ links: [{ id: made[0] }], cursor: null })
  })

  it("works in an app without organizations, managed by whoever canShare allows", async () => {
    const t = setup()
    const { link } = await t.api.create({ target: doc1, grantsView: true })
    expect(link).toMatchObject({ owner: { type: "app", id: null }, orgId: null, createdBy: null })
    const canView = async () => t.app.subjects.canView(null, doc1, { request: await opened(t, link) })
    expect(await canView()).toBe(true)
    const listed = async (userId: UserId) => (await t.api.list({ ...doc1 }, t.as(userId))).links.map(({ id }) => id)
    try {
      expect([await listed("solo"), await listed("sam")]).toEqual([[link.id], []])
      expect((await t.api.list({}, t.as("solo"))).links).toEqual([])
      expect((await t.api.list({ ...doc1, owner: "user" }, t.as("solo"))).links).toEqual([])
      // Someone who can see the document, whom `canShare` refuses.
      documents.set("doc-1", { viewers: ["solo", "sam"], shareable: false })
      expect(await listed("solo")).toEqual([])
      await expectCode(t.api.get({ linkId: link.id }, t.as("solo")), "NOT_FOUND")
      // Nobody made it, so nobody losing access ends it.
      documents.set("doc-1", { viewers: [] })
      expect(await canView()).toBe(true)
    } finally {
      documents.set("doc-1", { viewers: ["solo"] })
    }
    await expectCode(t.api.update({ linkId: link.id, enabled: false }, t.as("sam")), "NOT_FOUND")
    expect((await t.api.update({ linkId: link.id, enabled: false }, t.as("solo"))).link.enabled).toBe(false)
    expect(await canView()).toBe(false)
  })

  it("lets nobody in once its record joins or changes organization", async () => {
    const t = setup()
    const { link } = await t.api.create({ target: { ...inv1, subjectId: "inv-2" }, grantsView: true })
    const ref = { ...inv1, subjectId: "inv-2" }
    const request = await opened(t, link)
    expect(await t.app.subjects.canView(null, ref, { request })).toBe(true)
    invoices.set("inv-2", { orgId: "globex" })
    try {
      expect(await t.app.subjects.canView(null, ref, { request })).toBe(false)
    } finally {
      invoices.set("inv-2", { orgId: "acme" })
    }
  })
})

describe("removing a person's links", () => {
  it("takes those made for an address, in one organization, outside any, or everywhere", async () => {
    const t = setup({ baseUrl })
    const targets = [inv1, { ...inv1, subjectId: "inv-globex" }, doc1]
    for (const target of targets) {
      await t.api.create({ target, grantsView: true, for: sam })
    }
    const { link: kept } = await t.api.create({
      target: inv1,
      grantsView: true,
      for: { ...sam, email: "ann@client.example" }
    })
    const count = async () =>
      (await Promise.all(targets.map(async (target) => (await t.api.list(target)).links.length))) as number[]
    expect(await count()).toEqual([2, 1, 1])
    expect(await t.api.removePerson({ id: "SAM@client.example", orgId: "acme" })).toEqual({ removed: 1 })
    expect(await count()).toEqual([1, 1, 1])
    expect(await t.api.removePerson({ id: samsShare.id, orgId: null })).toEqual({ removed: 1 })
    expect(await count()).toEqual([1, 1, 0])
    expect(await t.api.removePerson({ id: samsShare.id })).toEqual({ removed: 1 })
    expect(await count()).toEqual([1, 0, 0])
    expect((await t.api.get({ linkId: kept.id })).link.for?.name).toBe("Sam Reyes")
    await t.app.deliverEvents()
    expect(t.events("person.removed").map(({ data }) => data)).toEqual([
      { id: samsShare.id, orgId: "acme" },
      { id: samsShare.id, orgId: null },
      { id: samsShare.id }
    ])
    expect((await t.send("POST", "/removePerson", { id: samsShare.id }, "ada")).status).toBe(405)
  })
})
