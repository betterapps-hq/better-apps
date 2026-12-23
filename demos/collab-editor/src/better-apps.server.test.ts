import { guestCookie } from "better-apps"
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import { app } from "./better-apps.server"
import { visitorHeader } from "./demo"
import { subjectOf } from "./letters"

const { url, secret } = vi.hoisted(() => ({ url: "https://rooms.test", secret: "a".repeat(32) }))

vi.mock("../env", () => ({ default: { PRESENCE_ROOMS_URL: url, PRESENCE_SECRET: secret } }))

/** Everything the rooms app was asked. It lets in whoever the app's server sends it. */
const asked: Request[] = []

beforeEach(() => {
  asked.length = 0
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const request = new Request(input, init)
    asked.push(request)
    return request.url.endsWith("/join") ? Response.json({ room: "room", ticket: "ticket" }) : new Response("ticket")
  })
})
afterEach(() => vi.unstubAllGlobals())

const isIn = async (joining: Promise<unknown>) =>
  joining.then(
    () => true,
    () => false
  )

function requestFor(visitor: string | null, hasCookie = true) {
  const request = new Request("https://letters.test/")
  const [cookie = ""] = guestCookie(request).split(";")
  return new Request(request, {
    headers: { ...(visitor && { [visitorHeader]: visitor }), ...(hasCookie && { cookie }) }
  })
}

it.each([
  { who: "someone signed in", request: requestFor("ada"), mayOpen: true },
  { who: "a guest with a link to write", request: requestFor("guest"), mayOpen: true },
  { who: "a guest nothing tells from another", request: requestFor("guest", false), mayOpen: false },
  { who: "a guest whose link doesn't let them write", request: requestFor("outsider"), mayOpen: false },
  { who: "a made-up name", request: requestFor("mallory"), mayOpen: false },
  { who: "someone who doesn't say who they are", request: requestFor(null), mayOpen: false }
])("gives $who the letter's text exactly when they can join its room: $mayOpen", async ({ request, mayOpen }) => {
  const letter = { id: "next-program" }
  expect(await isIn(app.api.presence.connect(subjectOf(letter), { request }))).toBe(mayOpen)
  expect(await isIn(app.api.texts.open({ letterId: letter.id }, { request }))).toBe(mayOpen)
  // The rooms app takes the server's word, so it mustn't even hear about a refused page.
  expect(asked).toHaveLength(mayOpen ? 2 : 0)
})

it("has no text for a letter that doesn't exist", async () => {
  await expect(app.api.texts.open({ letterId: "made-up" }, { request: requestFor("ada") })).rejects.toMatchObject({
    code: "NOT_FOUND"
  })
  expect(asked).toEqual([])
})

it("sends pages to the rooms app with a ticket, and shows it the secret both apps have", async () => {
  const opened = await app.api.texts.open({ letterId: "night-shift" }, { request: requestFor("ada") })
  expect(opened).toEqual({ address: `${url}/letters/night-shift`, ticket: "ticket" })
  expect(asked[0]?.method).toBe("POST")
  expect(asked[0]?.headers.get("authorization")).toBe(`Bearer ${secret}`)
})

it("doesn't let a page in when the rooms app doesn't", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }))
  expect(await isIn(app.api.texts.open({ letterId: "night-shift" }, { request: requestFor("ada") }))).toBe(false)
})
