import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { cloudflarePresence, remotePresence } from "./index.js"
import type { RemotePresenceOptions } from "./index.js"

const room = { subjectType: "invoice", subjectId: "inv-1", orgId: "acme" }
const secret = "a-test-secret-with-32-characters"

/** Asks a rooms app that answers with `response`, and returns the request it got. */
function rooms(options: Partial<RemotePresenceOptions>, response?: () => Response) {
  const requests: { url: string; init: RequestInit }[] = []
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    requests.push({ url, init })
    if (!response) {
      throw new TypeError("fetch failed")
    }
    return response()
  })
  const adapter = remotePresence({ url: "https://rooms.test/", secret, ...options })
  return { requests, ...adapter.createRooms({ subjects: {} }) }
}

afterEach(() => void vi.unstubAllGlobals())

describe("remotePresence", () => {
  it("sends the secret to the rooms app, and never anywhere it redirects to", async () => {
    const { list, requests } = rooms({}, () => Response.json([]))
    expect(await list(room)).toEqual([])
    expect(requests).toMatchObject([
      {
        url: "https://rooms.test/list",
        init: { method: "POST", redirect: "manual", headers: { authorization: `Bearer ${secret}` } }
      }
    ])
  })

  it("gives pages the rooms app's own address, and passes on why nobody got in", async () => {
    const arrival = {} as never
    const joined = rooms({}, () => Response.json({ ticket: "t", room: "abc" }))
    expect(await joined.join(room, arrival)).toEqual({ ticket: "t", room: "abc", url: "wss://rooms.test/rooms/abc" })
    const local = rooms({ url: () => "http://localhost:4210" }, () => Response.json({ ticket: "t", room: "abc" }))
    expect(await local.join(room, arrival)).toMatchObject({ url: "ws://localhost:4210/rooms/abc" })
    const refused = rooms({}, () => Response.json({ refused: "LIMIT_EXCEEDED" }))
    expect(await refused.join(room, arrival)).toEqual({ refused: "LIMIT_EXCEEDED" })
  })

  it.each<[string, Partial<RemotePresenceOptions>, (() => Response) | undefined]>([
    ["Presence needs the rooms app's address, which starts with http:// or https://.", { url: undefined }, undefined],
    ["Presence needs the rooms app's address, which starts with http:// or https://.", { url: "rooms" }, undefined],
    ["Presence needs the rooms app's secret, with at least 32 characters.", { secret: () => "short" }, undefined],
    ["The presence rooms app couldn't be reached.", {}, undefined],
    [
      "The presence rooms app refused the secret. Both apps need the same one.",
      {},
      () => new Response(null, { status: 401 })
    ],
    [
      "The presence rooms app answered with a redirect, as it does while its address needs a sign-in.",
      {},
      () => new Response(null, { status: 302 })
    ],
    [
      "The presence rooms app answered 500. No binding.",
      {},
      () => Response.json({ message: "No binding." }, { status: 500 })
    ],
    [
      "The presence rooms app answered 404. It may not be a presence rooms app.",
      {},
      () => new Response("<h1>Not found</h1>", { status: 404 })
    ]
  ])("fails with a reason: %s", async (message, options, response) => {
    await expect(rooms(options, response).disconnect(room, { userId: null })).rejects.toThrow(message)
  })
})

describe("cloudflarePresence", () => {
  it("loads in Node, and looks for its binding only when a room is used", async () => {
    const adapter = cloudflarePresence().createRooms({ subjects: {} })
    await expect(adapter.list(room)).rejects.toThrow(/cloudflare/)
  })
})
