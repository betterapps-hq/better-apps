import { createHmac } from "node:crypto"
import type { RoomTransaction } from "@better-apps/provider-node"
import { expect, it, vi } from "vite-plus/test"
import { webPubSubRooms } from "./rooms.js"

const host = "test.webpubsub.azure.com"
const secret = "test-key"
const ref = { subjectType: "invoice", subjectId: "inv", orgId: null }

async function reservation() {
  const hub = {
    url: async (user: string) => "wss://" + host + "/" + user,
    send: vi.fn<(id: string, message: string) => Promise<void>>(async () => undefined),
    close: vi.fn<(id: string) => Promise<void>>(async () => undefined)
  }
  const state = new Map<string, string>()
  const transaction: RoomTransaction = async (key, change, deliver) => {
    const snapshot = JSON.parse(state.get(key) ?? '{"entries":[],"sockets":[]}')
    const answer = change(snapshot)
    state.set(key, JSON.stringify(snapshot))
    await deliver(answer)
    return answer
  }
  const { adapter, handle } = webPubSubRooms(host, secret, hub, transaction)
  const rooms = adapter.createRooms({ subjects: { invoice: {} } })
  const joined = await rooms.join(ref, {
    key: "user",
    type: "user",
    name: "Ada",
    image: null,
    userId: "aa",
    limited: false,
    tab: "one",
    checkedAt: Date.now(),
    ttl: 300000
  })
  if ("refused" in joined) {
    throw new Error(joined.refused)
  }
  const event = (type: string, body = "", id = "first", signingKey = secret) =>
    handle(
      new Request("https://example.org", {
        method: "POST",
        headers: {
          "ce-connectionid": id,
          "ce-userid": joined.room,
          "ce-hub": "presence",
          "ce-type": "azure.webpubsub." + type,
          "ce-signature": "sha256=" + createHmac("sha256", signingKey).update(id).digest("hex")
        },
        body
      })
    )
  const connect = JSON.stringify({ subprotocols: ["better-apps-presence", "ticket." + joined.ticket] })
  return { rooms, hub, joined, event, connect, handle }
}

it("requires a signed callback and consumes a room ticket only once", async () => {
  const { rooms, hub, joined, event, connect, handle } = await reservation()
  expect(joined.url).toBe("wss://" + host + "/" + joined.room)
  expect(
    (
      await handle(
        new Request("https://example.org", { method: "OPTIONS", headers: { "webhook-request-origin": host } })
      )
    ).headers.get("webhook-allowed-origin")
  ).toBe(host)
  expect((await event("sys.connect", connect, "first", "forged")).status).toBe(403)
  expect((await event("sys.connect", "{}")).status).toBe(403)
  expect((await event("sys.connect", JSON.stringify({ subprotocols: ["better-apps-presence"] }))).status).toBe(403)
  expect(await (await event("sys.connect", connect)).json()).toEqual({ subprotocol: "better-apps-presence" })
  expect(hub.send).not.toHaveBeenCalled()
  expect((await event("sys.connect", connect, "second")).status).toBe(403)
  expect((await event("sys.connected")).status).toBe(204)
  expect(hub.send).toHaveBeenCalledWith("first", expect.stringContaining("Ada"))
  expect(await rooms.list(ref)).toMatchObject([{ userId: "aa" }])
  await event("user.message", "ping")
  expect(hub.send).toHaveBeenCalledWith("first", "pong")
  expect((await event("user.message", "x".repeat(10241))).status).toBe(413)
  await rooms.disconnect(ref, { userId: "aa" })
  expect(hub.close).toHaveBeenCalledWith("first")
  expect(await rooms.list(ref)).toEqual([])
})

it("removes disconnected sockets and closes stale connections after state loss", async () => {
  const { rooms, hub, event, connect } = await reservation()
  await event("sys.connect", connect)
  await event("sys.connected")
  await event("user.message", "{}")
  await event("sys.disconnected")
  expect(await rooms.list(ref)).toEqual([])
  await event("user.message", "ping", "forgotten")
  expect(hub.close).toHaveBeenCalledWith("forgotten")
})

it("rejects invalid callbacks and limits bytes before consuming a valid ticket", async () => {
  const { event, connect, hub } = await reservation()
  expect((await event("sys.connect", "{")).status).toBe(400)
  expect((await event("sys.connect", " ".repeat(65536) + connect)).status).toBe(413)
  expect((await event("sys.connect", connect)).status).toBe(200)
  expect((await event("sys.unrecognized")).status).toBe(403)
  expect((await event("user.message", "é".repeat(5121))).status).toBe(413)
  expect(hub.send).not.toHaveBeenCalled()
  expect((await event("sys.connected")).status).toBe(204)
  expect(hub.send).toHaveBeenCalledOnce()
})
