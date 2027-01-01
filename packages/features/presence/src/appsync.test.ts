import { afterEach, expect, it, vi } from "vite-plus/test"
import { createActivity } from "./activity.js"
import { AppSyncSocket } from "./appsync.js"
import { ping } from "./protocol.js"
import { createRecord } from "./record.js"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function transport() {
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
  const url = "wss://app.example.org/_better-apps/presence"
  const grant = btoa(JSON.stringify(data))
  return { send, url, grant, Browser, pages, outbound, data }
}

it("subscribes before opening the room, orders browser commands and forwards AppSync data", async () => {
  const { send, url, grant, Browser, pages, outbound, data } = transport()
  const socket = new AppSyncSocket(url, grant, Browser)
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

function pendingResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function join() {
  vi.useFakeTimers()
  const { send, url, grant, Browser, pages, outbound } = transport()
  const { record, reset } = createRecord(
    { subjectType: "page", subjectId: "one" },
    {
      join: async () => ({ url, ticket: "appsync." + grant }),
      WebSocket: () => Browser,
      tab: "tab",
      activity: createActivity()
    }
  )
  const leave = record.open()
  const welcome = async () => {
    await vi.advanceTimersByTimeAsync(0)
    const page = pages.at(-1)!
    const frame = (data: object) => page.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }))
    page.dispatchEvent(new Event("open"))
    frame({ type: "connection_ack" })
    const { id } = JSON.parse(outbound.at(-1)!)
    frame({ type: "subscribe_success", id })
    await vi.advanceTimersByTimeAsync(0)
    const message = JSON.stringify({
      welcome: {
        me: { id: "ada", type: "user", name: "Ada", image: null, userId: "ada" },
        expiresIn: 900,
        awayAfter: { idle: false, hidden: false }
      },
      sends: { cursors: true, metadata: true, typing: true, textSelections: true },
      rate: 60
    })
    frame({ type: "data", id, event: JSON.stringify({ message }) })
    await vi.advanceTimersByTimeAsync(40)
  }
  await welcome()
  send.mockClear()
  const commands = () => send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
  const move = (x: number) => record.shareCursor(() => ({ kind: "point", value: { x, y: 20 } }))
  return { send, record, move, commands, leave, reset, welcome }
}

it("sends the latest state after a slow POST and clears the cursor without replaying older moves", async () => {
  const { send, record, move, commands, leave } = await join()
  const first = pendingResponse()
  const second = pendingResponse()
  send.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  move(1)
  for (let x = 2; x <= 60; x++) {
    await vi.advanceTimersByTimeAsync(60)
    move(x)
    record.update({ line: x })
  }
  record.type("title")
  await vi.advanceTimersByTimeAsync(60)
  expect(commands()).toHaveLength(1)
  expect(JSON.parse(commands()[0].message).cursor.value.x).toBe(1)
  first.resolve(new Response(null, { status: 204 }))
  await vi.advanceTimersByTimeAsync(0)
  expect(JSON.parse(commands()[1].message)).toMatchObject({
    cursor: { value: { x: 60 } },
    metadata: { seq: 1, value: { line: 60 } },
    typing: "title"
  })
  move(61)
  await vi.advanceTimersByTimeAsync(60)
  record.shareCursor(null)
  record.stopTyping("title")
  second.resolve(new Response(null, { status: 204 }))
  await vi.advanceTimersByTimeAsync(100)
  expect(commands()).toHaveLength(3)
  expect(JSON.parse(commands()[2].message)).toEqual({ cursor: null, typing: null })
  leave()
  await vi.advanceTimersByTimeAsync(1)
  expect(commands().map((c) => c.type)).toEqual(["message", "message", "message", "close"])
})

it("never drains a previous session's pending movements into its replacement", async () => {
  const { send, move, commands, leave, reset, welcome, record } = await join()
  const held = pendingResponse()
  send.mockReturnValueOnce(held.promise)
  move(1)
  await vi.advanceTimersByTimeAsync(60)
  move(2)
  await vi.advanceTimersByTimeAsync(60)
  reset()
  record.shareCursor(null)
  await welcome()
  move(3)
  await vi.advanceTimersByTimeAsync(60)
  held.resolve(new Response(null, { status: 500 }))
  await vi.advanceTimersByTimeAsync(60)
  const positions = commands()
    .filter((c) => c.type === "message")
    .map((c) => JSON.parse(c.message).cursor?.value.x)
    .filter(Boolean)
  expect(positions).toEqual([1, 3])
  expect(record.store.getSnapshot().connection).toBe("open")
  leave()
  await vi.advanceTimersByTimeAsync(1)
})
