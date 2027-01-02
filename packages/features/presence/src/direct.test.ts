// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import { invoice, setup, type Page } from "../test/app.js"
import { browser } from "../test/browser.js"

const tick = (ms = 150) => vi.advanceTimersByTimeAsync(ms)
const point = (x: number) => ({ kind: "point", value: { x } })
const description = "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"
const rules = { directCursors: { stunUrls: ["stun:stun.example.com"] } }
const assignment = (page: Page) => [...page.messages].reverse().find((m) => m.peer !== undefined)?.peer

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("relays one data-only offer and answer between the two authorized sockets", async () => {
  const { enter } = setup(rules)
  const ada = await enter({ userId: "ada" })
  const bob = await enter({ userId: "bob" })
  await tick()
  const key = assignment(ada)?.key
  if (!key) {
    throw new Error("Missing pairing")
  }
  expect(assignment(ada)).toMatchObject({ id: bob.me().id, offer: true })
  expect(assignment(bob)).toMatchObject({ key, id: ada.me().id, offer: false })
  const offer = { key, type: "offer", sdp: description } as const
  const answer = { key, type: "answer", sdp: description } as const
  bob.send({ signal: offer })
  ada.send({ signal: { ...offer, key: "0".repeat(32) } })
  ada.send({ signal: { ...offer, sdp: description + "m=audio 1\r\n" } })
  ada.send({ signal: offer })
  ada.send({ signal: offer })
  await tick()
  expect(ada.messages.filter((m) => m.signal)).toEqual([])
  expect(bob.messages.filter((m) => m.signal)).toEqual([{ signal: offer }])
  bob.send({ signal: answer })
  await tick()
  expect(ada.messages.filter((m) => m.signal)).toEqual([{ signal: answer }])
  const tab = await enter({ userId: "bob" })
  await tick()
  expect(assignment(ada)).toBeNull()
  tab.close()
  await tick()
  expect(assignment(ada)?.key).toBeTruthy()
  expect(assignment(ada)?.key).not.toBe(key)
  ada.send({ signal: offer })
  await tick()
  expect(bob.messages.filter((m) => m.signal)).toHaveLength(1)
})

it("doesn't offer direct cursors to anonymous users, or when the app turns cursors off", async () => {
  for (const [options, userId] of [
    [rules, "ann"],
    [{ ...rules, sends: { cursors: false } }, "bob"],
    [{}, "bob"]
  ] as const) {
    const { enter } = setup(options)
    const ada = await enter({ userId: "ada" })
    const other = await enter({ userId })
    await tick()
    expect(assignment(ada)).toBeUndefined()
    expect(assignment(other)).toBeUndefined()
  }
})

// A browser boundary. The real room admits both records and must carry both descriptions
// before the two channels can open.
function network() {
  const links: Channel[] = []
  class Channel {
    label = "better-apps-cursors"
    readyState = "connecting"
    bufferedAmount = 0
    onmessage?: (e: { data: string }) => void
    onopen?: () => void
    onclose?: () => void
    constructor() {
      links.push(this)
    }
    send(data: string) {
      if (!blocked) {
        links.find((link) => link !== this)?.onmessage?.({ data })
      }
    }
    close() {
      if (this.readyState === "closed") {
        return
      }
      this.readyState = "closed"
      this.onclose?.()
    }
  }
  let blocked = false
  let listener: ((event: { channel: Channel }) => void) | undefined
  class Peer {
    iceGatheringState = "complete"
    localDescription: { sdp: string } | null = null
    ondatachannel?: typeof listener
    createDataChannel() {
      return new Channel()
    }
    async createOffer() {
      return { type: "offer" }
    }
    async createAnswer() {
      return { type: "answer" }
    }
    async setLocalDescription() {
      this.localDescription = { sdp: description }
    }
    async setRemoteDescription({ type }: { type: string }) {
      if (type === "offer") {
        listener = this.ondatachannel
      } else {
        listener?.({ channel: new Channel() })
        for (const link of links) {
          link.readyState = "open"
        }
        for (const link of links) {
          link.onopen?.()
        }
      }
    }
    close() {
      for (const link of links) {
        link.close()
      }
    }
  }
  vi.stubGlobal("RTCPeerConnection", Peer)
  return {
    links,
    block: () => {
      blocked = true
    }
  }
}

async function together() {
  const server = setup(rules)
  const a = browser(server, { userId: "ada" })
  const b = browser(server, { userId: "bob" })
  const ada = a.presence.record(invoice)
  const bob = b.presence.record(invoice)
  const leave = ada.open()
  bob.open()
  await tick(350)
  return { ada, bob, leave, server, a, b }
}

it("moves and clears directly without waiting for the managed queue, then recovers the latest position", async () => {
  const { links } = network()
  const { ada, bob } = await together()
  expect(ada.store.getSnapshot().cursorTransport).toBe("webrtc")
  expect(bob.store.getSnapshot().cursorTransport).toBe("webrtc")
  ada.shareCursor(() => point(7))
  await tick(1)
  expect(bob.cursors.getSnapshot()[0]?.place.value).toEqual({ x: 7 })
  ada.shareCursor(null)
  await tick(1)
  expect(bob.cursors.getSnapshot()).toEqual([])
  ada.shareCursor(() => point(9))
  await tick(1)
  expect(bob.cursors.getSnapshot()[0]?.place.value).toEqual({ x: 9 })
  links[0]?.close()
  await tick()
  expect(ada.store.getSnapshot().cursorTransport).toBe("managed")
  expect(bob.cursors.getSnapshot()[0]?.place.value).toEqual({ x: 9 })
  ada.shareCursor(() => point(20))
  await tick()
  expect(bob.cursors.getSnapshot()[0]?.place.value).toEqual({ x: 20 })
})

it("ignores a late position, malformed messages and stale senders", async () => {
  const { links } = network()
  const { ada, bob, leave } = await together()
  const receive = links[1]?.onmessage
  const send = (seq: number, x: number) =>
    receive?.({ data: JSON.stringify({ seq, cursor: { ...point(x), at: seq, since: 1 } }) })
  send(5, 12)
  send(4, 8)
  receive?.({ data: "{" })
  receive?.({ data: JSON.stringify({ seq: 6, cursor: { kind: "point" } }) })
  expect(bob.cursors.getSnapshot()[0]?.place.value).toEqual({ x: 12 })
  leave()
  await tick()
  send(7, 42)
  expect(ada.store.getSnapshot().me).toBeNull()
  expect(bob.cursors.getSnapshot()).toEqual([])
  expect(bob.store.getSnapshot().cursorTransport).toBe("managed")
})

it("keeps managed delivery while WebRTC is unavailable", async () => {
  vi.stubGlobal("RTCPeerConnection", undefined)
  const { ada, bob } = await together()
  ada.shareCursor(() => point(3))
  await tick()
  expect(bob.cursors.getSnapshot()[0]?.place.value).toEqual({ x: 3 })
  expect(bob.store.getSnapshot().cursorTransport).toBe("managed")
})

it("reverts to the room after a silent network failure", async () => {
  const { block } = network()
  const { ada, bob } = await together()
  expect(ada.store.getSnapshot().cursorTransport).toBe("webrtc")
  block()
  ada.shareCursor(() => point(27))
  await tick(7000)
  expect(ada.store.getSnapshot().cursorTransport).toBe("managed")
  expect(bob.cursors.getSnapshot()[0]?.place.value).toEqual({ x: 27 })
})
