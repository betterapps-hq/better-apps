import { afterEach, expect, it, vi } from "vite-plus/test"
import { AppSyncSocket } from "./appsync.js"
import { ping } from "./protocol.js"
afterEach(() => vi.unstubAllGlobals())
it("subscribes before opening the room, orders browser commands and forwards AppSync data", async () => {
  const data = {
    url: "wss://rt.example.org/event/realtime",
    token: "proof",
    channel: "/presence/user",
    subscribe: { authorization: "subscribe" },
    connect: { authorization: "connect" }
  }
  const outbound: string[] = []
  const pages: EventTarget[] = []
  class Browser extends EventTarget {
    readyState = 1
    bufferedAmount = 0
    constructor(url: string, protocols: string[]) {
      super()
      pages.push(this)
      expect(url).toBe("wss://rt.example.org/event/realtime")
      expect(protocols[0]).toBe("aws-appsync-event-ws")
      expect(protocols[1]).toMatch(/^header-/)
    }
    send(body: string) {
      outbound.push(body)
    }
    close() {
      this.dispatchEvent(new Event("close"))
    }
  }

  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
  vi.stubGlobal("fetch", send)
  const socket = new AppSyncSocket("wss://app.example.org/_better-apps/presence", btoa(JSON.stringify(data)), Browser)
  const input = vi.fn<(event: Event) => void>()
  socket.addEventListener("message", input)
  const page = pages[0]
  const frame = (message: object) => page.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }))
  page!.dispatchEvent(new Event("open"))
  expect(JSON.parse(outbound[0])).toEqual({ type: "connection_init" })
  frame({ type: "connection_ack" })
  const subscription = JSON.parse(outbound[1])
  expect(subscription).toMatchObject({ channel: data.channel, authorization: data.subscribe })
  expect(send).not.toHaveBeenCalled()
  frame({ type: "subscribe_success", id: subscription.id })
  socket.send(ping.request)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  frame({ type: "data", id: subscription.id, event: JSON.stringify({ message: "welcome" }) })
  expect(input.mock.calls[0][0]).toMatchObject({ data: "welcome" })
  frame({
    type: "data",
    id: subscription.id,
    event: [JSON.stringify({ message: "bye" }), JSON.stringify({ close: true })]
  })
  expect(input.mock.calls[1][0]).toMatchObject({ data: "bye" })
  await vi.waitFor(() => expect(socket.bufferedAmount).toBe(0))
  expect(socket.readyState).toBe(3)
  expect(send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).type)).toEqual(["open", "message", "close"])
})
