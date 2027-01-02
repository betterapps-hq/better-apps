import { createHash } from "node:crypto"
import { afterEach, it, expect, vi } from "vite-plus/test"
import * as Y from "yjs"
import { CollaborationRoom, dispatchRoomRequest, upgradeRoom } from "./cloudflare.js"
import { cursorFrame } from "./cursor.js"
import { DurableDocument, type Storage, type Session } from "./durableDocument.js"
import { roomHost } from "./host.js"
import { schemaBytes } from "./schema.js"
import { frames, counter, join, num, tags } from "./wire.js"

function storage(): Storage {
  const rows = new Map<string, unknown>()
  let alarm: number | null = null
  return {
    kv: {
      get: <T>(key: string) => structuredClone(rows.get(key)) as T | undefined,
      put: (key, value) => rows.set(key, structuredClone(value)),
      delete: (key) => rows.delete(key),
      list: <T>({ prefix }: { prefix: string }) =>
        new Map([...rows].filter(([key]) => key.startsWith(prefix))) as Map<string, T>
    },
    transactionSync: (run) => run(),
    getAlarm: async () => alarm,
    setAlarm: async (time) => {
      alarm = time
    }
  }
}
const fields = { title: "text" } as const
const schema = schemaBytes(fields)
const empty = new Uint8Array(16)
const ref = { subjectId: "one", subjectType: "page", organizationId: "org" }
const actor = { actor: "user:ada", tab: "tab", edit: true }
function open(client: number, writer = empty, revision = 0n, encoded = schema) {
  const resume = writer !== empty
  return {
    tag: tags.open,
    body: join(
      Uint8Array.of(Number(resume)),
      num(encoded.length, 2),
      encoded,
      writer,
      num(client),
      counter(revision),
      resume ? Uint8Array.of(0) : new Uint8Array()
    )
  }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("renews an idle writer only for its authorized owner", () => {
  vi.useFakeTimers()
  const store = new DurableDocument(storage())
  store.initialize([...schema], [])
  const session = { ...actor }
  const base = store.receive(session, open(42), vi.fn())
  const resume = open(42, base.body.slice(9, 25))
  vi.advanceTimersByTime(23 * 3600000)
  expect(store.receive(session, resume, vi.fn()).tag).toBe(tags.base)
  vi.advanceTimersByTime(2 * 3600000)
  expect(store.expire()).toBeGreaterThan(Date.now())
  expect(store.receive({ ...actor, actor: "user:other" }, resume, vi.fn()).tag).toBe(tags.fault)
  vi.advanceTimersByTime(22 * 3600000)
  expect(store.expire()).toBe(Infinity)
})

it.each(["richText", "text", "map", "array"] as const)(
  "rejects incompatible %s updates without publishing or storing them",
  (kind) => {
    const store = new DurableDocument(storage())
    const encoded = schemaBytes({ content: kind })
    store.initialize([...encoded], [])
    const before = store.snapshot()
    const session = { ...actor }
    const doc = new Y.Doc()
    const emit = vi.fn<() => void>()
    const writer = store.receive(session, open(doc.clientID, empty, 0n, encoded), emit).body.slice(9, 25)
    if (kind === "array") {
      doc.getText("content").insert(0, "text")
    } else {
      doc.getArray("content").insert(0, ["value"])
    }
    expect(
      store.receive(session, { tag: tags.change, body: join(writer, counter(1n), Y.encodeStateAsUpdate(doc)) }, emit)
        .tag
    ).toBe(tags.fault)
    expect(store.snapshot()).toEqual(before)
    expect(emit).not.toHaveBeenCalled()
  }
)

it("allows formatted XML but rejects a nested non-XML child", () => {
  const store = new DurableDocument(storage())
  const encoded = schemaBytes({ body: "richText", info: "map", items: "array" })
  store.initialize([...encoded], [])
  const session = { ...actor }
  const doc = new Y.Doc()
  const emit = vi.fn<() => void>()
  const writer = store.receive(session, open(doc.clientID, empty, 0n, encoded), emit).body.slice(9, 25)
  const paragraph = new Y.XmlElement("p")
  doc.getXmlFragment("body").insert(0, [paragraph])
  const text = new Y.XmlText()
  paragraph.insert(0, [text])
  text.insert(0, "one", { bold: true })
  paragraph.setAttribute("align", "left")
  doc.getMap("info").set("key", { title: "one" })
  doc.getArray("items").push([1])
  function submit(n: bigint, bytes: Uint8Array) {
    return store.receive(session, { tag: tags.change, body: join(writer, counter(n), bytes) }, emit).tag
  }
  expect(submit(1n, Y.encodeStateAsUpdate(doc))).toBe(tags.saved)
  const vector = Y.encodeStateVector(doc)
  paragraph.insert(1, [new Y.Map() as unknown as Y.XmlElement])
  expect(submit(2n, Y.encodeStateAsUpdate(doc, vector))).toBe(tags.fault)
  expect(emit).toHaveBeenCalledOnce()
})

it("stores multi-part snapshots with the receipt and never applies a retried sequence twice", () => {
  vi.useFakeTimers()
  const db = storage()
  const store = new DurableDocument(db)
  const editor: Session = { ...actor }
  expect(store.initialize([...schema], [])).toBe(true)
  expect(store.initialize([], [])).toBe(false)
  const changes = vi.fn<() => void>()
  const doc = new Y.Doc()
  const base = store.receive(editor, open(doc.clientID), changes)
  const writer = base.body.slice(9, 25)
  expect(store.receive(editor, open(doc.clientID), changes).tag).toBe(tags.fault)
  doc.getText("title").insert(0, "a".repeat(60100))
  const bytes = Y.encodeStateAsUpdate(doc)
  const batch = { tag: tags.change, body: join(writer, counter(1n), bytes) }
  const saved = store.receive(editor, batch, changes)
  expect(saved.tag).toBe(tags.saved)
  const reloaded = new DurableDocument(db)
  expect(reloaded.receive(editor, batch, changes)).toEqual(saved)
  expect(changes).toHaveBeenCalledTimes(1)
  const fresh = new Y.Doc()
  Y.applyUpdate(fresh, reloaded.snapshot())
  expect(fresh.getText("title").toString()).toBe(doc.getText("title").toString())
  const resume = open(doc.clientID, writer, 1n)
  expect(reloaded.receive(editor, resume, changes).body[0]).toBe(2)
  expect(reloaded.receive(editor, open(doc.clientID, writer), changes).body[0]).toBe(1)
  const other = { ...editor, actor: "user:grace" }
  expect(reloaded.receive(other, resume, changes).tag).toBe(tags.fault)
  expect(reloaded.receive({ ...other, edit: false }, open(33), changes).tag).toBe(tags.fault)
  expect(reloaded.receive(other, batch, changes).tag).toBe(tags.fault)
  expect(reloaded.receive(editor, { tag: tags.change, body: join(writer, counter(3n), bytes) }, changes).tag).toBe(
    tags.fault
  )
  const retire = { tag: tags.retire, body: join(writer, counter(1n), createHash("sha256").update(bytes).digest()) }
  expect(reloaded.receive(editor, retire, changes).body[24]).toBe(1)
  expect(reloaded.receive(editor, batch, changes).tag).toBe(tags.fault)
  expect(reloaded.expire()).toBeGreaterThan(Date.now())
  vi.advanceTimersByTime(86400001)
  expect(reloaded.expire()).toBe(Infinity)
  expect(reloaded.snapshot()).toEqual(store.snapshot())
})

type Socket = Parameters<CollaborationRoom["webSocketClose"]>[0]
function socket() {
  let data: unknown
  return {
    readyState: 1,
    send: vi.fn<(value: string | Uint8Array) => void>(),
    close: vi.fn<() => void>(),
    serializeAttachment: (value: unknown) => {
      data = structuredClone(value)
    },
    deserializeAttachment: () => data
  }
}
function worker() {
  const ends: ReturnType<typeof socket>[] = []
  vi.stubGlobal("WebSocketRequestResponsePair", class {})
  vi.stubGlobal(
    "WebSocketPair",
    class {
      0 = {}
      1 = socket()
    }
  )
  // The native Node Response constructor rejects the Workers WebSocket upgrade status.
  vi.stubGlobal(
    "Response",
    class extends Response {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        super(body, init?.status === 101 ? { status: 200 } : init)
      }
    }
  )
  const ctx = {
    storage: storage(),
    setWebSocketAutoResponse: vi.fn<() => void>(),
    getWebSockets: () => ends as unknown as Socket[],
    acceptWebSocket: (ws: Socket) => ends.push(ws as unknown as ReturnType<typeof socket>)
  }
  let room = new CollaborationRoom(ctx)
  const host = roomHost({
    origin: "https://rooms.test",
    secret: "a".repeat(40),
    deployment: "test",
    request: (url, init) => room.fetch(new Request(url, init))
  })
  const rules = { sharedFields: fields, presence: { cursors: true, metadata: true, typing: true }, shareUserIds: true }
  const issue = async (who = actor) => host.issue(ref, await host.guard(ref), rules, who)
  const upgrade = async (ticket: string) =>
    room.fetch(
      new Request("https://rooms.test" + (await host.path(ref)) + "/connections", {
        headers: { upgrade: "websocket", "sec-websocket-protocol": "better-apps-collaboration, ticket." + ticket }
      })
    )
  const read = async (path: string) => room.fetch(new Request("https://rooms.test" + (await host.path(ref)) + path))
  return {
    host,
    issue,
    upgrade,
    read,
    ends,
    get room() {
      return room
    },
    wake() {
      room = new CollaborationRoom(ctx)
    }
  }
}

it("counts only visible participants and omits old positions once delivery stops", async () => {
  const w = worker()
  async function add(name: string, hidden = false, documentOnly = false) {
    const ticket = await w.host.issue(
      ref,
      await w.host.guard(ref),
      {
        sharedFields: fields,
        ...(documentOnly ? {} : { presence: { cursors: { maxConnections: 1 } } })
      },
      { ...actor, actor: name, hidden }
    )
    await w.upgrade(ticket.ticket)
    return w.ends.at(-1)!
  }
  const first = await add("first")
  const hidden = await add("hidden", true)
  await add("server", false, true)
  expect(JSON.parse(String(first.send.mock.lastCall![0])).active).toBe(3)
  const position = { x: 0.2, y: 0.1, target: "page", width: 300, height: 200, since: 1, at: 5 }
  w.room.webSocketMessage(first as unknown as Socket, cursorFrame(position, null, 0).slice().buffer)
  expect(hidden.send.mock.lastCall![0]).toBeInstanceOf(Uint8Array)
  const second = await add("second")
  const roster = second.send.mock.calls.map(([data]) => JSON.parse(String(data))).find((m) => m.type === "roster")
  expect(roster.members).toHaveLength(1)
  expect(roster.members[0]).not.toHaveProperty("position")
  expect(JSON.parse(String(first.send.mock.lastCall![0])).active).toBe(1)
  w.room.webSocketClose(second as unknown as Socket)
  expect(JSON.parse(String(first.send.mock.lastCall![0])).active).toBe(3)
})

it("rebuilds live membership after sleep and rejects reused and stale tickets", async () => {
  vi.useFakeTimers()
  const w = worker()
  const { ticket } = await w.issue()
  await w.upgrade(ticket)
  expect((await w.upgrade(ticket)).status).toBe(403)
  const a = w.ends[0]!
  const first = a as unknown as Socket
  w.room.webSocketMessage(first, JSON.stringify({ metadata: { page: "one" }, typing: true }))
  const cursor = { x: 0.2, y: 0.1, target: "page", width: 300, height: 200, since: 1, at: 5 }
  w.room.webSocketMessage(first, cursorFrame(cursor, null, 0).slice().buffer)
  await w.upgrade((await w.issue({ ...actor, actor: "user:grace" })).ticket)
  const second = w.ends[1]!
  expect(second.send.mock.calls.map(([data]) => JSON.parse(String(data)))).toContainEqual(
    expect.objectContaining({
      type: "roster",
      members: [expect.objectContaining({ person: "ada", position: expect.any(Array) })]
    })
  )
  w.room.webSocketMessage(first, cursorFrame(cursor, cursor, 1).slice().buffer)
  expect(second.send.mock.lastCall?.[0]).toBeInstanceOf(Uint8Array)
  w.wake()
  expect(await (await w.read("/members")).json()).toMatchObject([
    { person: "ada", state: { metadata: { page: "one" } } },
    { person: "grace" }
  ])
  w.room.webSocketMessage(first, cursorFrame(cursor, cursor, 2).slice().buffer)
  expect(a.close).toHaveBeenCalled()
  w.room.webSocketError(first)
  const stale = await w.issue()
  await w.room.alarm()
  vi.advanceTimersByTime(31000)
  await w.room.alarm()
  expect((await w.upgrade(stale.ticket)).status).toBe(403)
  const waiting = await w.issue()
  const fence = await w.host.fence(ref)
  expect(second.close).toHaveBeenCalled()
  expect((await w.host.pendingFence(ref))?.operation).toBe(fence.operation)
  await expect(w.issue()).rejects.toThrow("409")
  await w.host.finish(fence)
  expect(await w.host.pendingFence(ref)).toBeNull()
  expect((await w.upgrade(waiting.ticket)).status).toBe(403)
  await w.host.finish(await w.host.fence(ref), true)
  expect((await w.read("")).status).toBe(404)
})
it("broadcasts committed changes and exposes the same snapshot after waking", async () => {
  vi.useFakeTimers()
  const w = worker()
  const openTab = async (name: string, client: number) => {
    await w.upgrade((await w.issue({ ...actor, actor: "user:" + name })).ticket)
    const tab = w.ends.at(-1)!
    const socket = tab as unknown as Socket
    const { generation } = JSON.parse(String(tab.send.mock.calls[0]![0])) as { generation: string }
    const send = (tag: number, body: Uint8Array) => {
      for (const frame of frames({ tag, body }, generation)) {
        w.room.webSocketMessage(socket, frame.slice().buffer)
      }
    }
    send(tags.open, open(client).body)
    const frame = tab.send.mock.lastCall![0] as Uint8Array
    expect(frame[0]).toBe(tags.base)
    return { tab, send, socket, writer: frame.slice(34, 50) }
  }
  const doc = new Y.Doc()
  const a = await openTab("ada", doc.clientID)
  const b = await openTab("grace", 0)
  doc.getText("title").insert(0, "Live")
  a.send(tags.change, join(a.writer, counter(1n), Y.encodeStateAsUpdate(doc)))
  expect(a.tab.send.mock.lastCall![0][0]).toBe(tags.saved)
  expect(b.tab.send.mock.lastCall![0][0]).toBe(tags.applied)
  w.wake()
  const copy = new Y.Doc()
  Y.applyUpdate(copy, new Uint8Array(await (await w.read("/document")).arrayBuffer()))
  expect(copy.getText("title").toString()).toBe("Live")
  w.room.webSocketMessage(a.socket, "{}")
  w.room.webSocketMessage(b.socket, "invalid")
  expect(b.tab.close).toHaveBeenCalled()
  vi.advanceTimersByTime(901000)
  await w.room.alarm()
  expect(a.tab.close).toHaveBeenCalled()
})

it("keeps room administration private and forwards only same-origin socket upgrades", async () => {
  const fetch = vi.fn<(request: Request) => Promise<Response>>(async () => new Response(null, { status: 204 }))
  const rooms = { getByName: vi.fn<(id: string) => { fetch: typeof fetch }>(() => ({ fetch })) }
  const origin = "https://worker.example"
  const id = "a".repeat(64)
  const base = origin + "/rooms/" + id
  const headers = { upgrade: "websocket", origin }
  const connect = new Request(base + "/connections", { headers })
  for (const request of [
    new Request(base + "/connections"),
    new Request(connect.url, { headers: { ...headers, origin: "https://other.example" } }),
    new Request(base + "/tickets", { headers }),
    new Request(base + "/connections", { method: "POST", headers })
  ]) {
    expect((await upgradeRoom(rooms, request, origin)).status).toBe(403)
  }
  expect((await dispatchRoomRequest(rooms, new Request(origin))).status).toBe(404)
  expect(fetch).not.toHaveBeenCalled()
  expect((await upgradeRoom(rooms, connect, origin)).status).toBe(204)
  expect(rooms.getByName).toHaveBeenCalledWith(id)
  expect(fetch).toHaveBeenCalledWith(connect)
})
