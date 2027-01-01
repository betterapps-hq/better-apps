import { ping } from "@better-apps/presence/room"
import { expect, it, vi } from "vite-plus/test"
import { callbackBody, sharedRooms, type RoomTransaction } from "./rooms.js"

const ref = { subjectType: "invoice", subjectId: "1234", orgId: null }
const arrival = {
  key: "user",
  type: "user",
  name: "Ada",
  image: null,
  userId: "aa",
  limited: false,
  tab: "one",
  ttl: 300000
} as const
function setup() {
  const state = new Map<string, string>()
  const transaction: RoomTransaction = async (key, change, deliver) => {
    const snapshot = JSON.parse(state.get(key) ?? '{"entries":[],"sockets":[]}')
    const answer = change(snapshot)
    state.set(key, JSON.stringify(snapshot))
    await deliver(answer)
    return answer
  }
  const hub = {
    send: vi.fn<(id: string, message: string) => Promise<void>>(async () => undefined),
    close: vi.fn<(id: string) => Promise<void>>(async () => undefined)
  }
  const connect = () => sharedRooms({ subjects: { invoice: {} } }, transaction, hub)
  return { connect, hub }
}

it.each([true, false])(
  "shares tickets, welcome messages and revocation across replicas with deferred delivery %s",
  async (pending) => {
    const { connect, hub } = setup()
    const first = connect(),
      second = connect()
    const grant = await first.rooms.join(ref, { ...arrival, checkedAt: Date.now() })
    if ("refused" in grant) {
      throw new Error(grant.refused)
    }
    const { ticket, room } = grant
    expect(await second.open(room, "page", ticket, pending)).toBe(true)
    expect(hub.send.mock.calls.length === 0).toBe(pending)
    await first.receive(room, "page", "connected")
    expect(hub.send).toHaveBeenCalledWith("page", expect.stringContaining("welcome"))
    expect(await first.open(room, "other", ticket, pending)).toBe(false)
    expect(await second.rooms.list(ref)).toMatchObject([{ userId: "aa" }])
    await first.receive(room, "page", "message", ping.request)
    expect(hub.send).toHaveBeenCalledWith("page", ping.response)
    await second.receive(room, "page", "message", "{}")
    await first.rooms.disconnect(ref, { userId: "aa" })
    await second.receive(room, "page", "message", ping.request)
    expect(hub.close).toHaveBeenCalledWith("page")
    await first.receive(room, "page", "disconnected")
    expect(await second.rooms.list(ref)).toEqual([])
  }
)
it("bounds callback bodies independently of Content-Length", async () => {
  const post = (body?: string) => new Request("https://app.example.org", { method: "POST", body })
  expect(await callbackBody(post(), 1)).toBe("")
  expect(await callbackBody(post("🧵"), 3)).toBeNull()
  expect(await callbackBody(post("🧵"), 4)).toBe("🧵")
})
