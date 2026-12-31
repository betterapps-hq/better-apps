import { memoryStorage } from "@better-apps/attachments"
import { commentSubjectTypes } from "@better-apps/comments"
import { localPresence } from "@better-apps/presence"
import { createTestApp } from "@better-apps/testing"
import { guestCookie } from "better-apps"
import { expect, it } from "vite-plus/test"
import { pageSubject, spaceSubject } from "../subjects"
import type { Pass } from "../text/pageRoom"
import type { PageRooms } from "../text/rooms"
import { createFeatures, createSubjects, type Invitation } from "./features"

const url = new URL("https://pages.test")
const pages = new Map([
  ["open-day", "acme"],
  ["moon-garden", "globex"]
])

const users = [
  { id: "ada", name: "Ada Lovelace", orgId: "acme", roles: ["owner"] },
  { id: "alan", name: "Alan Turing", orgId: "acme", roles: ["writer"] },
  { id: "grace", name: "Grace Hopper", orgId: "acme", roles: ["commenter"] },
  { id: "dorothy", name: "Dorothy Vaughan", orgId: "acme", roles: ["viewer"] },
  { id: "mae", name: "Mae Jemison", orgId: "globex", roles: ["owner"] }
]

/** The app at an address, with its rooms in memory, and what each tab that got into a page's text may do there. */
function setupAt(appUrl: URL) {
  const passes: Pass[] = []
  const rooms: PageRooms = {
    admit: async (_pageId, pass) => {
      passes.push(pass)
      return "ticket"
    },
    outline: async () => ({ title: "", words: "" }),
    recheck: async () => undefined,
    clear: async () => undefined,
    addressOf: (pageId) => `/rooms/${pageId}`,
    connect: async () => new Response(null, { status: 426 })
  }
  const spacesOf = async (pageIds: readonly string[]) => pageIds.map((id) => pages.get(id) ?? null)
  const { app, identity } = createTestApp({
    users,
    subjects: createSubjects({ spacesOf }),
    features: createFeatures({
      url: appUrl,
      storage: memoryStorage(),
      secret: "a".repeat(32),
      presence: localPresence(),
      rooms,
      spacesOf
    })
  })
  return { app, identity, passes }
}

/** The app, and how people and links get into its pages. */
async function setup(guests: boolean) {
  const { app, identity, passes } = setupAt(url)
  /** Opens a new link for a role in a browser with these cookies, and returns the one it has after that. */
  async function openLink(role: Invitation["role"], cookie = "") {
    const metadata: Invitation = { role, guests }
    const { link } = await app.api.shortLinks.create(
      { target: spaceSubject("acme"), owner: "org", grantsView: true, metadata },
      { actor: identity.actor("ada") }
    )
    const opened = await app.handler(new Request(new URL(`/s/${link.code}`, url), { headers: { cookie } }))
    return opened?.headers.getSetCookie()[0]?.split(";")[0] ?? ""
  }
  const linkCookie = await openLink("writer")
  const guest = guestCookie(new Request(url)).split(";")[0] ?? ""

  const requestFrom = (userId: string | null, cookies: readonly string[]) =>
    new Request(url, { headers: { ...(userId && identity.headers(userId)), cookie: cookies.join("; ") } })
  const isIn = async (joining: Promise<unknown>) =>
    joining.then(
      () => true,
      () => false
    )
  return {
    app,
    identity,
    openLink,
    passes,
    /** Whether someone gets into a page's room and its text. */
    async open(pageId: string, { userId = null, hasLink = false, isKnown = true }: Visit) {
      const cookies = [...(hasLink ? [linkCookie] : []), ...(isKnown ? [guest] : [])]
      const request = requestFrom(userId, cookies)
      return {
        room: await isIn(app.api.presence.connect(pageSubject(pageId), { request })),
        text: await isIn(app.api.texts.open({ pageId }, { request }))
      }
    }
  }
}

interface Visit {
  userId?: string | null
  /** Whether they opened the space's invite link. */
  hasLink?: boolean
  /** Whether their browser has the cookie that tells one guest from another. */
  isKnown?: boolean
}

it.each([
  { userId: "ada", canWrite: true },
  { userId: "alan", canWrite: true },
  { userId: "grace", canWrite: false },
  { userId: "dorothy", canWrite: false }
])("lets $userId into a page of their space, writing: $canWrite", async ({ userId, canWrite }) => {
  const { open, passes } = await setup(true)
  expect(await open("open-day", { userId })).toEqual({ room: true, text: true })
  expect(passes).toEqual([{ canWrite }])
})

it("only lets someone with an invite link watch, even when joining would let them write", async () => {
  const { open, passes } = await setup(true)
  expect(await open("open-day", { hasLink: true })).toEqual({ room: true, text: true })
  expect(await open("open-day", { userId: "mae", hasLink: true })).toEqual({ room: true, text: true })
  expect(passes).toEqual([{ canWrite: false }, { canWrite: false }])
})

it("shares invite links on btap.app, and lets whoever opens one watch in the app", async () => {
  const appUrl = new URL("https://pages.localhost")
  const { app, identity } = setupAt(appUrl)
  const { link } = await app.api.shortLinks.create(
    { target: spaceSubject("acme"), owner: "org", grantsView: true, metadata: { role: "viewer", guests: true } },
    { actor: identity.actor("ada") }
  )
  expect(link.shortUrl).toBe(`https://btap.app.pages.localhost/s/${link.code}`)

  const opened = await app.handler(new Request(link.shortUrl ?? ""))
  expect(opened?.headers.get("location")).toBe("https://pages.localhost/join/acme")
  const cookies = opened?.headers.getSetCookie() ?? []
  // Browsers keep these for the app too only when they name its host.
  expect(cookies.map((cookie) => /; Domain=([^;]+)/.exec(cookie)?.[1])).toEqual(["pages.localhost", "pages.localhost"])

  const cookie = cookies.map((value) => value.split(";")[0]).join("; ")
  const page = new Request(new URL("/pages/open-day", appUrl), { headers: { cookie } })
  await expect(app.api.texts.open({ pageId: "open-day" }, { request: page })).resolves.toBeDefined()
})

it("sends a link that doesn't work to the app", async () => {
  const { app } = setupAt(new URL("https://pages.localhost"))
  const opened = await app.handler(new Request("https://btap.app.pages.localhost/s/made-up"))
  expect(opened?.headers.get("location")).toBe("https://pages.localhost/join")
})

it.each<{ who: string; guests?: boolean; pageId?: string; visit: Visit }>([
  { who: "a stranger", visit: {} },
  { who: "someone in another space", visit: { userId: "mae" } },
  { who: "someone with a link that takes no guests", guests: false, visit: { hasLink: true } },
  { who: "a guest nothing tells from another", visit: { hasLink: true, isKnown: false } },
  { who: "someone with a link to another space", pageId: "moon-garden", visit: { hasLink: true } },
  { who: "anyone into a page that doesn't exist", pageId: "made-up", visit: { userId: "ada", hasLink: true } }
])("doesn't let $who in", async ({ guests = true, pageId = "open-day", visit }) => {
  const { open, passes } = await setup(guests)
  expect(await open(pageId, visit)).toEqual({ room: false, text: false })
  // The rooms take the server's word, so they mustn't even hear about someone who's refused.
  expect(passes).toEqual([])
})

it.each([
  { userId: "alan", canComment: true },
  { userId: "grace", canComment: true },
  { userId: "dorothy", canComment: false }
])("lets $userId comment, reply, react and add files: $canComment", async ({ userId, canComment }) => {
  const { app, identity } = await setup(true)
  const { comments, reactions, attachments } = app.api
  const page = pageSubject("open-day")
  const { thread, comment } = await comments.createThread(
    { ...page, comment: { text: "Doors at ten?" } },
    { actor: identity.actor("ada") }
  )
  const subject = { subjectType: commentSubjectTypes.comment, subjectId: comment.id }
  const as = { actor: identity.actor(userId) }
  const file = { name: "map.pdf", contentType: "application/pdf", size: 10 }
  const tries = await Promise.allSettled([
    comments.createThread({ ...page, comment: { text: "And lunch?" } }, as),
    comments.reply({ threadId: thread.id, text: "Ten it is." }, as),
    reactions.react({ ...subject, emoji: "🎉" }, as),
    attachments.createUpload({ ...file, ...subject }, as),
    comments.resolveThread({ threadId: thread.id }, as)
  ])
  expect(tries.map(({ status }) => status === "fulfilled")).toEqual(tries.map(() => canComment))
  expect((await comments.getThread({ threadId: thread.id }, as)).thread.id).toBe(thread.id)
})

it("goes by the last link someone opened when they have several", async () => {
  const { app, openLink } = await setup(true)
  const cookie = await openLink("writer", await openLink("viewer"))
  const request = new Request(url, { headers: { cookie } })
  const { shares } = await app.subjects.getVisitor(spaceSubject("acme"), { actor: null, request })
  expect(shares.map(({ metadata }) => metadata?.role)).toEqual(["viewer", "writer"])
})
