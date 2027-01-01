import { ping } from "@better-apps/presence/room"
import type { RoomTransaction } from "@better-apps/provider-node"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { events } from "./events.js"
import { appSyncRooms } from "./rooms.js"

const origin = "https://app.example.org"
const ref = { subjectType: "invoice", subjectId: "inv", orgId: null }
const grant = () =>
  events("us-east-1", "example.org", "rt.example.org", async () => ({
    accessKeyId: "example",
    secretAccessKey: "not-for-browsers",
    sessionToken: "session"
  }))
afterEach(() => vi.unstubAllGlobals())

async function reservation() {
  const api = grant()
  const publish = vi.spyOn(api, "publish").mockResolvedValue(undefined)
  const state = new Map<string, string>()
  const transaction: RoomTransaction = async (key, change, deliver) => {
    const snapshot = JSON.parse(state.get(key) ?? '{"entries":[],"sockets":[]}')
    const result = change(snapshot)
    state.set(key, JSON.stringify(snapshot))
    await deliver(result)
    return result
  }
  const { adapter, handle } = appSyncRooms(origin, "secret", api, transaction)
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
  const data = JSON.parse(Buffer.from(joined.ticket.slice("appsync.".length), "base64url").toString())
  const post = (type: string, message?: string, token = data.token) =>
    handle(
      new Request(origin, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type, token, message })
      })
    )
  return { rooms, publish, joined, post, data, handle }
}
it("scopes signed subscriptions, refuses tampered and replayed tickets and disconnects members", async () => {
  const { rooms, publish, data, post } = await reservation()
  expect(data.channel).toMatch(/^\/presence\/[a-f0-9]{32}\/[a-f0-9]{32}$/)
  expect(JSON.stringify(data)).not.toContain("not-for-browsers")
  expect(data.connect.authorization).toContain("AWS4-HMAC-SHA256")
  expect(data.subscribe.authorization).not.toEqual(data.connect.authorization)
  expect((await post("open", undefined, "0".repeat(192))).status).toBe(403)
  expect((await post("open")).status).toBe(204)
  expect((await post("open")).status).toBe(403)
  expect(await rooms.list(ref)).toMatchObject([{ userId: "aa" }])
  expect((await post("message", ping.request)).status).toBe(204)
  expect(publish).toHaveBeenCalledWith(data.channel.split("/").slice(2).join(""), ping.response)
  expect((await post("publish")).status).toBe(403)
  expect((await post("message", "a".repeat(18000))).status).toBe(413)
  await rooms.disconnect(ref, { userId: "aa" })
  expect(await rooms.list(ref)).toEqual([])
  expect((await post("close")).status).toBe(204)
})
it("publishes signed events and treats partial failure as an error", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ successful: [{}] }))
    .mockResolvedValueOnce(Response.json({ failed: [{}] }))
  vi.stubGlobal("fetch", send)
  const id = "a".repeat(32) + "b".repeat(32)
  await grant().publish(id, "hello")
  const [url, init] = send.mock.calls[0]
  expect(url).toBe("https://example.org/event")
  expect(JSON.parse(String(init?.body))).toEqual({
    channel: `/presence/${"a".repeat(32)}/${"b".repeat(32)}`,
    events: [JSON.stringify({ message: "hello" })]
  })
  await expect(grant().publish(id)).rejects.toThrow("deliver")
})
