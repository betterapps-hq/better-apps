import { describe, expect, it, vi } from "vite-plus/test"
import { memoryDatabase } from "../test/memory-database.js"
import {
  createBetterApps,
  defineAction,
  defineEvent,
  defineFeature,
  guestCookie,
  setupFeature,
  type Actor,
  type BetterAppsEvent,
  type BetterAppsFeature,
  type ErrorContext,
  type GrantCheck,
  type Share
} from "./index.js"

const ada: Actor = { userId: "ada", orgId: null, roles: [] }
const bob: Actor = { userId: "bob", orgId: null, roles: [] }

const poster = { subjectType: "design", subjectId: "poster" }
const flyer = { subjectType: "design", subjectId: "flyer" }
const nobody = { shares: [], author: null }

const anyone: Share = { metadata: { canComment: true }, person: null }
const forAnn: Share = { metadata: null, person: { id: "ann@client.example", name: "Ann Lee" } }
const forSam: Share = {
  metadata: { canApprove: true },
  person: { id: "sam@client.example", name: "Sam Reyes", email: "sam@client.example" }
}

/** Shares the poster through whatever a request's header names, in the order it was opened. */
function sharing(id: string, header = `x-${id}`) {
  const named: Record<string, Share> = { anyone, ann: forAnn, sam: forSam }
  const getShares = vi.fn<(checks: readonly GrantCheck[]) => Share[][]>((checks) =>
    checks.map(({ subjectType, subjectId, request }) =>
      subjectType === "design" && subjectId === "poster"
        ? (request.headers.get(header) ?? "").split(",").flatMap((name) => named[name] ?? [])
        : []
    )
  )
  return { getShares, feature: defineFeature({ id, grants: { getShares } }) }
}

function setup(features: BetterAppsFeature[], onError?: (error: unknown, context: ErrorContext) => void) {
  return createBetterApps({
    database: memoryDatabase().database,
    identity: {
      getActor: async (request) => (request.headers.get("x-user") === "bob" ? bob : null),
      getActorsFor: async () => []
    },
    // Only Ada can see designs by the app's rules.
    subjects: { design: { canView: ({ actor }) => actor.userId === "ada" }, page: { canView: () => true } },
    features,
    onError
  })
}

function requestWith(headers: Record<string, string> = {}) {
  return new Request("https://app.test/", { headers })
}

/** A browser's call to the notes feature's action. */
function addNote(headers: Record<string, string>) {
  return new Request("https://app.test/api/apps/notes", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers }
  })
}

/** A browser that has been given its own guest cookie, as opening a link for anyone does. */
function guest() {
  const cookie = guestCookie(requestWith()).split(";")[0] ?? ""
  return { cookie, secret: cookie.split("=")[1] ?? "" }
}

describe("subjects.getVisitor", () => {
  it("knows nothing about someone nothing was shared with", async () => {
    const { subjects } = setup([sharing("links").feature])
    expect(await subjects.getVisitor(poster, { actor: null })).toEqual(nobody)
    expect(await subjects.getVisitor(poster, { actor: null, request: requestWith() })).toEqual(nobody)
    // Having been a guest somewhere doesn't make them one here.
    const { cookie } = guest()
    expect(await subjects.getVisitor(poster, { actor: null, request: requestWith({ cookie }) })).toEqual(nobody)
    expect(
      await subjects.getVisitor(flyer, { actor: null, request: requestWith({ cookie, "x-links": "anyone" }) })
    ).toEqual(nobody)
  })

  it("names the person a share was made for, and passes on what the app stored", async () => {
    const { subjects } = setup([sharing("links").feature])
    const request = requestWith({ "x-links": "sam", ...guest() })
    expect(await subjects.getVisitor(poster, { actor: null, request })).toEqual({
      shares: [forSam],
      author: { type: "external", name: "Sam Reyes", id: "sam@client.example" }
    })
  })

  it("calls someone a share for anyone let in a guest, without a name", async () => {
    const { subjects } = setup([sharing("links").feature])
    const request = requestWith({ "x-links": "anyone", cookie: guest().cookie })
    expect(await subjects.getVisitor(poster, { actor: null, request })).toEqual({
      shares: [anyone],
      author: { type: "guest", name: "", id: expect.stringMatching(/^[0-9a-f]{32}$/) }
    })
    // Without the cookie, there's nothing to tell them apart by.
    const bare = requestWith({ "x-links": "anyone" })
    expect(await subjects.getVisitor(poster, { actor: null, request: bare })).toEqual({
      shares: [anyone],
      author: null
    })
  })

  it("keeps a signed-in user themselves, whoever the link they opened was made for", async () => {
    const { subjects } = setup([sharing("links").feature])
    const request = requestWith({ "x-links": "sam", cookie: guest().cookie })
    expect(await subjects.canView(bob, poster)).toBe(false)
    expect(await subjects.canView(bob, poster, { request })).toBe(true)
    expect(await subjects.getVisitor(poster, { actor: bob, request })).toEqual({
      shares: [forSam],
      author: { type: "user", userId: "bob" }
    })
    const alone = await subjects.getVisitor(poster, { actor: bob, request: requestWith() })
    expect(alone).toEqual({ shares: [], author: { type: "user", userId: "bob" } })
  })

  it("says what was shared even with someone the app's rules already let in", async () => {
    const { subjects } = setup([sharing("links").feature])
    const visitor = await subjects.getVisitor(poster, { actor: ada, request: requestWith({ "x-links": "anyone" }) })
    expect(visitor).toEqual({ shares: [anyone], author: { type: "user", userId: "ada" } })
  })

  it("answers for one person at a time: whoever's link was opened last", async () => {
    const { subjects } = setup([sharing("links").feature])
    const opened = async (links: string) =>
      subjects.getVisitor(poster, { actor: null, request: requestWith({ "x-links": links, cookie: guest().cookie }) })
    expect(await opened("ann,sam")).toEqual({
      shares: [forSam],
      author: { type: "external", name: "Sam Reyes", id: "sam@client.example" }
    })
    expect(await opened("sam,ann")).toEqual({
      shares: [forAnn],
      author: { type: "external", name: "Ann Lee", id: "ann@client.example" }
    })
    // Shares for anyone stay, and never replace a person.
    expect(await opened("anyone,ann,sam,anyone")).toEqual({
      shares: [anyone, forSam, anyone],
      author: { type: "external", name: "Sam Reyes", id: "sam@client.example" }
    })
  })

  it("takes the last person from the feature listed last, when several share", async () => {
    const links = sharing("links").feature
    const passes = sharing("passes").feature
    const request = requestWith({ "x-links": "ann,anyone", "x-passes": "sam" })
    const linksFirst = await setup([links, passes]).subjects.getVisitor(poster, { actor: null, request })
    expect(linksFirst.author).toMatchObject({ name: "Sam Reyes" })
    expect(linksFirst.shares).toEqual([anyone, forSam])
    const linksLast = await setup([passes, links]).subjects.getVisitor(poster, { actor: null, request })
    expect(linksLast.author).toMatchObject({ name: "Ann Lee" })
    expect(linksLast.shares).toEqual([forAnn, anyone])
  })

  it("refuses a subject type the app doesn't have", async () => {
    const { subjects } = setup([])
    await expect(subjects.getVisitor({ subjectType: "order", subjectId: "1" }, { actor: null })).rejects.toThrow(
      `There's no "order" subject type.`
    )
  })
})

describe("guests' ids", () => {
  const { subjects } = setup([
    defineFeature({ id: "open", grants: { getShares: (checks) => checks.map(() => [anyone]) } })
  ])
  const idOf = async (cookie: string, ref = poster) => {
    const { author } = await subjects.getVisitor(ref, { actor: null, request: requestWith({ cookie }) })
    return author?.type === "guest" ? author.id : null
  }

  it("tell two guests on one record apart, and stay the same for each", async () => {
    const [first, second] = [guest(), guest()]
    expect(await idOf(first.cookie)).not.toBeNull()
    expect(await idOf(first.cookie)).not.toBe(await idOf(second.cookie))
    expect(await idOf(first.cookie)).toBe(await idOf(`theme=dark; ${first.cookie}; other=1`))
  })

  it("differ from record to record, so nobody can follow a guest", async () => {
    const { cookie } = guest()
    const ids = [
      await idOf(cookie),
      await idOf(cookie, flyer),
      await idOf(cookie, { subjectType: "page", subjectId: "poster" }),
      // Two records whose type and id run together the same way.
      await idOf(cookie, { subjectType: "page", subjectId: "a" })
    ]
    expect(new Set(ids).size).toBe(4)
  })

  it("can't be used as the cookie, nor give the secret away", async () => {
    const { cookie, secret } = guest()
    const id = (await idOf(cookie)) ?? ""
    expect(secret).not.toContain(id)
    for (const forged of [id, id + id, id.padEnd(64, "0"), id.padStart(64, "0")]) {
      expect(await idOf(`better-apps-guest=${forged}`)).not.toBe(id)
    }
    expect(await idOf(`better-apps-guest=${id}`)).toBeNull()
  })

  it("need a cookie core wrote", async () => {
    for (const value of ["", "short", "g".repeat(64), "A".repeat(64), "0".repeat(65)]) {
      expect(await idOf(`better-apps-guest=${value}`)).toBeNull()
    }
    expect(await idOf(`not-better-apps-guest=${guest().secret}`)).toBeNull()
  })
})

describe("guestCookie", () => {
  it("gives each new browser a secret of its own, only for the server and only over HTTPS", () => {
    const header = guestCookie(requestWith())
    expect(header).toMatch(
      /^better-apps-guest=[0-9a-f]{64}; Path=\/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure$/
    )
    expect(guestCookie(requestWith())).not.toBe(header)
    expect(guestCookie(new Request("http://localhost:3000/"))).not.toContain("Secure")
  })

  it("keeps the secret a browser already has, and replaces one it couldn't have written", () => {
    const { cookie } = guest()
    expect(guestCookie(requestWith({ cookie: `theme=dark; ${cookie}` })).split(";")[0]).toBe(cookie)
    expect(guestCookie(requestWith({ cookie: "better-apps-guest=guess" }))).toMatch(/^better-apps-guest=[0-9a-f]{64};/)
  })

  it("covers a parent domain only from a host under it, and lasts as long as asked", () => {
    const from = (url: string, domain: string) => guestCookie(new Request(url), { domain, maxAge: 60 })
    expect(from("https://go.example.com/", "example.com")).toContain("; Domain=example.com; Max-Age=60;")
    expect(from("https://example.com/", ".Example.com")).toContain("; Domain=example.com;")
    expect(from("https://links.acme.test/", "example.com")).not.toContain("Domain")
    expect(from("https://notexample.com/", "example.com")).not.toContain("Domain")
  })
})

describe("subjects.getVisitors", () => {
  it("answers many checks in order with one call of each feature, asking repeats once per actor", async () => {
    const { feature, getShares } = sharing("links")
    const { subjects } = setup([feature])
    const [sams, anns] = [requestWith({ "x-links": "sam" }), requestWith({ "x-links": "ann" })]
    const visitors = await subjects.getVisitors([
      { actor: null, ...poster, request: sams },
      { actor: null, ...poster, request: anns },
      { actor: null, ...poster },
      { actor: bob, ...poster, request: sams },
      { actor: null, ...flyer, request: sams },
      { actor: null, ...poster, request: sams }
    ])
    expect(visitors.map(({ author }) => author)).toEqual([
      expect.objectContaining({ name: "Sam Reyes" }),
      expect.objectContaining({ name: "Ann Lee" }),
      null,
      { type: "user", userId: "bob" },
      null,
      expect.objectContaining({ name: "Sam Reyes" })
    ])
    expect(getShares).toHaveBeenCalledTimes(1)
    expect(getShares.mock.calls[0]?.[0]).toEqual([
      { ...poster, actor: null, request: sams },
      { ...poster, actor: null, request: anns },
      { ...poster, actor: bob, request: sams },
      { ...flyer, actor: null, request: sams }
    ])
  })

  it("lets a share depend on who's signed in", async () => {
    const membersOnly = defineFeature({
      id: "community",
      grants: { getShares: (checks) => checks.map(({ actor }) => (actor ? [anyone] : [])) }
    })
    const { subjects } = setup([membersOnly])
    const request = requestWith()
    expect(
      await subjects.canViewMany([
        { actor: null, ...poster, request },
        { actor: bob, ...poster, request }
      ])
    ).toEqual([false, true])
  })
})

describe("what stays closed", () => {
  it("shares nothing through a feature that fails or answers with anything but lists", async () => {
    const failure = new Error("The share service is down.")
    const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
    const broken = defineFeature({
      id: "broken",
      grants: {
        getShares: () => {
          throw failure
        }
      }
    })
    // What a feature written for a yes or no would answer.
    const yesOrNo = defineFeature({
      id: "yes-or-no",
      grants: { getShares: (checks) => checks.map((_, index) => index === 0) as unknown as Share[][] }
    })
    const { subjects } = setup([broken, yesOrNo], onError)
    const checks = [
      { actor: null, ...poster, request: requestWith() },
      { actor: null, ...flyer, request: requestWith() }
    ]
    expect(await subjects.canViewMany(checks)).toEqual([false, false])
    expect(await subjects.getVisitors(checks)).toEqual([nobody, nobody])
    expect(onError).toHaveBeenCalledWith(failure, { feature: "broken" })
  })

  it("leaves an action's actor and author empty for guests and named people", async () => {
    const seen: unknown[] = []
    const notes = defineFeature({
      id: "notes",
      http: { add: { method: "POST", path: "/" } },
      actions: {
        add: defineAction({
          handler: ({ actor, author, trusted }) => {
            seen.push({ actor, author, trusted })
            return null
          }
        })
      }
    })
    const app = setup([sharing("links").feature, notes])
    const post = async (headers: Record<string, string>) => app.handler(addNote(headers))
    const responses = [
      await post({ "x-links": "sam" }),
      await post({ "x-links": "anyone", cookie: guest().cookie }),
      await post({ "x-links": "sam", "x-user": "bob" })
    ]
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200])
    expect(seen).toEqual([
      { actor: null, author: null, trusted: false },
      { actor: null, author: null, trusted: false },
      { actor: bob, author: { type: "user", userId: "bob" }, trusted: false }
    ])
    expect(responses.map((response) => response.headers.get("set-cookie"))).toEqual([null, null, null])
  })

  it("never asks about shares when nothing shares, or a check has no request", async () => {
    const { feature, getShares } = sharing("links")
    const { subjects } = setup([feature])
    await subjects.getVisitor(poster, { actor: null })
    await subjects.getVisitors([])
    await subjects.canView(null, poster)
    // The app's own rules already let Ada see it.
    await subjects.canView(ada, poster, { request: requestWith({ "x-links": "sam" }) })
    expect(getShares).not.toHaveBeenCalled()

    const plain = setup([])
    const request = requestWith({ cookie: guest().cookie })
    expect(await plain.subjects.getVisitor(poster, { actor: null, request })).toEqual(nobody)
    expect(await plain.subjects.canView(null, poster, { request })).toBe(false)
  })
})

describe("events about visitors", () => {
  it("say who did it when the feature names them, and the call's author otherwise", async () => {
    const heard: BetterAppsEvent[] = []
    const own = setupFeature({ events: { added: defineEvent<{ by: string }>() } })
    const notes = own.defineFeature({
      id: "notes",
      http: { add: { method: "POST", path: "/" } },
      actions: {
        add: own.defineAction({
          handler: async ({ actor, emit, request, subjects }) => {
            const { author } = await subjects.getVisitor(poster, { actor, request })
            emit("added", { by: "visitor" }, author ? { author } : undefined)
            emit("added", { by: "call" })
            return null
          }
        })
      }
    })
    const audit = defineFeature({ id: "audit", on: { notes: { added: (event) => void heard.push(event) } } })
    const app = setup([sharing("links").feature, notes, audit])
    const post = async (headers: Record<string, string>) => app.handler(addNote(headers))
    await post({ "x-links": "anyone", cookie: guest().cookie })
    await post({ "x-links": "sam", "x-user": "bob" })
    expect(heard.map(({ actor, author, data }) => ({ actor, author, data }))).toEqual([
      {
        actor: null,
        author: { type: "guest", name: "", id: expect.stringMatching(/^[0-9a-f]{32}$/) },
        data: { by: "visitor" }
      },
      { actor: null, author: null, data: { by: "call" } },
      { actor: bob, author: { type: "user", userId: "bob" }, data: { by: "visitor" } },
      { actor: bob, author: { type: "user", userId: "bob" }, data: { by: "call" } }
    ])
  })
})
