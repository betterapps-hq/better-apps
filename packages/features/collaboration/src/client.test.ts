import { expect, it, vi, afterEach } from "vite-plus/test"
import { createCollaborationClient, smoothCursor } from "./client.js"
import { cursorFrame, readCursor } from "./cursor.js"
import { checkRooms, schemaBytes, signals } from "./schema.js"
import { counter, frames, hex, id, join, maxDocument, readCounter, receiver, tags } from "./wire.js"

const gen = "ab".repeat(16)
const p = { x: 0.3, y: 0.4, width: 500, height: 700, target: "header", at: 200, since: 0 }
const full = { presence: { typing: true, selections: true, cursors: true, metadata: true } }
const ref = { subjectType: "page", subjectId: "one" } as const
const other = { id: 145, name: "Ben", person: "b", color: "rose", state: {} }
const connect = async () => ({ url: "ws://localhost", ticket: "opaque" })
const welcome = {
  type: "welcome",
  generation: gen,
  id: 1,
  ttl: 60000,
  schema: [],
  canEdit: false,
  presence: 31,
  active: 31,
  watching: false,
  color: "teal"
}
function make(admit = connect) {
  const sockets: Transport[] = []
  class Transport {
    onmessage?: (e: { data: unknown }) => void
    onclose?: () => void
    send = vi.fn<(data: string) => void>()
    close = vi.fn<() => void>()
    bufferedAmount = 0
    emit(data: unknown) {
      this.onmessage?.({ data: data instanceof Uint8Array ? data.buffer : JSON.stringify(data) })
    }
  }
  const client = createCollaborationClient({
    subjects: { page: full },
    connect: admit,
    socket: () => {
      const socket = new Transport()
      sockets.push(socket)
      return socket as unknown as WebSocket
    }
  })
  const record = client.record(ref)
  return { record, client, sockets }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it("shares a socket, sends on demand, deduplicates tabs and expires typing", async () => {
  vi.useFakeTimers()
  const { client, record: r, sockets } = make()
  const watch = vi.fn<() => void>(),
    stop = r.subscribe(watch)
  const close = r.open(),
    close2 = client.record(ref).open()
  await vi.advanceTimersByTimeAsync(0)
  expect(sockets).toHaveLength(1)
  const ws = sockets[0]!
  ws.emit(welcome)
  r.move(p)
  expect(ws.send).not.toHaveBeenCalled()
  ws.emit({ type: "join", member: other })
  expect(ws.send).toHaveBeenCalledWith(cursorFrame(p, null, 0))
  ws.emit({ type: "join", member: { ...other, id: 7 } })
  expect(r.snapshot().others).toHaveLength(1)
  ws.emit({ type: "state", id: 145, state: { typing: true, away: false } })
  expect(r.snapshot().others[0]?.state.typing).toBe(true)
  const point = cursorFrame(p, null, 0)
  ws.emit(join(point.subarray(0, 1), Uint8Array.of(145, 1), point.subarray(1)))
  expect(r.snapshot().others[0]?.cursor).toEqual(p)
  ws.emit(Uint8Array.of(18, 145, 1))
  expect(r.snapshot().others[0]?.cursor).toBeNull()
  r.update({ typing: true })
  await vi.advanceTimersByTimeAsync(3001)
  expect(JSON.parse(ws.send.mock.lastCall![0])).toEqual({ typing: false })
  ws.emit({ type: "leave", id: 7 })
  ws.emit({ type: "leave", id: 145 })
  expect(r.snapshot().others).toEqual([])
  expect(r.snapshot().visibleOthers).toEqual([])
  expect(watch).toHaveBeenCalled()
  stop()
  close()
  close()
  expect(ws.close).not.toHaveBeenCalled()
  close2()
  await Promise.resolve()
  expect(ws.close).toHaveBeenCalledOnce()
  client.dispose()
})
it("discards stale callbacks after a reconnect and shuts down when disposed", async () => {
  vi.useFakeTimers()
  const { client, record: r, sockets } = make()
  const close = r.open()
  await vi.advanceTimersByTimeAsync(0)
  const ws = sockets[0]!
  ws.emit(welcome)
  ws.onclose!()
  expect(r.snapshot().connection).toBe("reconnecting")
  await vi.advanceTimersByTimeAsync(200)
  ws.emit({ type: "join", member: other })
  sockets[1]!.emit(welcome)
  expect(r.snapshot().others).toHaveLength(0)
  client.dispose()
  expect(() => client.record(ref)).toThrow("Unknown collaboration")
  close()
})
async function connected(admit = connect) {
  vi.useFakeTimers()
  const f = make(admit)
  f.record.open()
  await vi.advanceTimersByTimeAsync(0)
  const ws = f.sockets[0]!
  ws.emit(welcome)
  ws.emit({ type: "roster", members: [{ ...other, state: { typing: true }, position: [...cursorFrame(p, null, 0)] }] })
  return { ...f, ws }
}
it("rejoins after a deployment interrupts ticket issuance and respects a subsequent refusal", async () => {
  const ticket = await connect()
  const issue = vi
    .fn<typeof connect>()
    .mockResolvedValueOnce(ticket)
    .mockRejectedValueOnce({ code: "INTERNAL_ERROR", status: 500 })
    .mockRejectedValueOnce({ code: "HTTP_ERROR", status: 503 })
    .mockRejectedValueOnce({ code: "NETWORK_ERROR", status: 0 })
    .mockResolvedValueOnce(ticket)
    .mockRejectedValueOnce({ code: "FORBIDDEN", status: 403 })
  const { client, record, ws, sockets } = await connected(issue)
  ws.onclose!()
  await vi.advanceTimersByTimeAsync(2400)
  expect(record.snapshot().connection).toBe("reconnecting")
  expect(sockets).toHaveLength(2)
  sockets[1]!.emit(welcome)
  expect(record.snapshot()).toMatchObject({ connection: "open", showReconnecting: false })
  sockets[1]!.onclose!()
  await vi.advanceTimersByTimeAsync(500)
  expect(record.snapshot().connection).toBe("refused")
  client.dispose()
})
it("keeps display positions during a reconnect without faking live peers or carrying typing state", async () => {
  const { client, record, ws, sockets } = await connected()
  ws.onclose!()
  expect(record.snapshot()).toMatchObject({
    connection: "reconnecting",
    canEdit: false,
    others: [],
    showReconnecting: false
  })
  expect(record.snapshot().visibleOthers).toEqual([{ name: "Ben", person: "b", color: "rose", cursor: p }])
  await vi.advanceTimersByTimeAsync(200)
  const next = sockets[1]!
  next.emit(welcome)
  expect(record.snapshot().visibleOthers[0]?.cursor).toEqual(p)
  next.emit({ type: "join", member: { ...other, id: 8 } })
  expect(record.snapshot().others[0]?.cursor).toBeNull()
  expect(record.snapshot().visibleOthers).toHaveLength(1)
  expect(record.snapshot().visibleOthers[0]?.cursor).toEqual(p)
  const fresh = { ...p, x: 0.8 }
  const bytes = cursorFrame(fresh, null, 0)
  next.emit(join(bytes.subarray(0, 1), Uint8Array.of(8), bytes.subarray(1)))
  expect(record.snapshot().visibleOthers[0]?.cursor).toEqual(fresh)
  next.emit(Uint8Array.of(18, 8))
  expect(record.snapshot().visibleOthers[0]?.cursor).toBeNull()
  await vi.advanceTimersByTimeAsync(2001)
  expect(record.snapshot().showReconnecting).toBe(false)
  client.dispose()
})
it("stops paused signals, clears stale positions and resumes with a full cursor", async () => {
  const { client, record, ws } = await connected()
  expect(record.snapshot().color).toBe("teal")
  record.move(p)
  ws.emit({ type: "signals", active: 17, watching: false })
  expect(record.snapshot().others[0]).toMatchObject({ cursor: null, state: {} })
  ws.send.mockClear()
  record.update({ typing: true, selection: 42 })
  const latest = { ...p, x: 0.7 }
  record.move(latest)
  expect(ws.send).not.toHaveBeenCalled()
  record.update({ metadata: "here" })
  expect(ws.send).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ metadata: "here" }))
  await vi.advanceTimersByTimeAsync(25)
  ws.emit({ type: "signals", active: 31, watching: false })
  expect(ws.send).toHaveBeenCalledWith(cursorFrame(latest, null, 1))
  expect(JSON.parse(ws.send.mock.lastCall![0])).toEqual({ typing: true, selection: 42, metadata: "here" })
  client.dispose()
})
it("expires the display and shows one warning at two seconds across repeated retries", async () => {
  const { client, record, ws, sockets } = await connected()
  ws.onclose!()
  await vi.advanceTimersByTimeAsync(200)
  sockets[1]!.emit(welcome)
  sockets[1]!.onclose!()
  await vi.advanceTimersByTimeAsync(200)
  sockets[2]!.onclose!()
  await vi.advanceTimersByTimeAsync(1599)
  expect(record.snapshot().showReconnecting).toBe(false)
  expect(record.snapshot().visibleOthers[0]?.cursor).toEqual(p)
  await vi.advanceTimersByTimeAsync(1)
  expect(record.snapshot()).toMatchObject({ connection: "reconnecting", showReconnecting: true, visibleOthers: [] })
  sockets[3]!.emit(welcome)
  expect(record.snapshot()).toMatchObject({ connection: "open", showReconnecting: false })
  client.dispose()
})
it("bridges departures from a stale owner but drops positions on a new generation or lost access", async () => {
  const { client, record, ws, sockets } = await connected()
  ws.onclose!()
  await vi.advanceTimersByTimeAsync(200)
  const next = sockets[1]!
  next.emit(welcome)
  next.emit({ type: "join", member: other })
  next.emit({ type: "leave", id: other.id })
  expect(record.snapshot().others).toHaveLength(0)
  expect(record.snapshot().visibleOthers[0]?.cursor).toEqual(p)
  next.emit({ type: "join", member: other })
  next.onclose!()
  await vi.advanceTimersByTimeAsync(200)
  sockets[2]!.emit({ ...welcome, generation: "ef".repeat(16) })
  expect(record.snapshot().visibleOthers).toHaveLength(0)
  client.dispose()

  const denied = await connected(
    vi
      .fn(connect)
      .mockResolvedValueOnce(await connect())
      .mockRejectedValue(new Error("refused"))
  )
  denied.ws.onclose!()
  await vi.advanceTimersByTimeAsync(200)
  expect(denied.record.snapshot()).toMatchObject({ connection: "refused", showReconnecting: false, visibleOthers: [] })
  denied.client.dispose()
})
it("clears retained cursors and cancels the warning on disposal", async () => {
  const { client, record, ws } = await connected()
  ws.onclose!()
  client.dispose()
  expect(vi.getTimerCount()).toBe(0)
  expect(record.snapshot()).toMatchObject({ connection: "closed", visibleOthers: [], showReconnecting: false })
})
it("declines invalid rules, disabled signals and refused connections", async () => {
  expect(() => checkRooms({})).toThrow("at least one")
  expect(() => checkRooms({ page: {} })).toThrow("Enable presence")
  for (const maxConnections of [0, -1, 2.5, 2 ** 32]) {
    expect(() => checkRooms({ page: { presence: { cursors: { maxConnections } } } })).toThrow("connection limit")
  }
  expect(() => schemaBytes({})).toThrow("between 1")
  expect(() => schemaBytes({ "bad name": "map" })).toThrow("Invalid shared")
  expect(signals({})).toBe(0)
  const client = createCollaborationClient({
    subjects: { page: { presence: true } },
    connect: async () => {
      throw new Error("denied")
    }
  })
  const r = client.record(ref)
  r.open()
  await Promise.resolve()
  expect(r.snapshot().connection).toBe("refused")
  expect(() => r.move(p)).toThrow("disabled")
  expect(() => r.update({ typing: true })).toThrow("disabled")
  client.dispose()
})
it("resets compressed positions on a target change, rejects missing definitions and keeps the final point", () => {
  const move = cursorFrame(p, p, 4)
  expect(move).toHaveLength(15)
  const inbound = join(move.subarray(0, 1), Uint8Array.of(120), move.slice(1))
  expect(readCursor(inbound, () => p)).toEqual({ id: 120, cursor: p })
  expect(() => readCursor(inbound, () => null)).toThrow("Missing cursor")
  expect(() => readCursor(Uint8Array.of(16), () => p)).toThrow("cursor")
  expect(() => cursorFrame({ ...p, x: -1 }, p, 0)).toThrow("Invalid cursor")
  expect(cursorFrame(null, p, 0)).toEqual(Uint8Array.of(18))
  expect(cursorFrame({ ...p, target: "other" }, p, 1)[0]).toBe(17)
  vi.useFakeTimers()
  const draw = vi.fn<(point: typeof p | null) => void>()
  let step: FrameRequestCallback = () => undefined
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    step = cb
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", vi.fn<() => void>())
  const show = smoothCursor(draw)
  show(p)
  expect(draw).toHaveBeenLastCalledWith(p)
  vi.advanceTimersByTime(15)
  show({ ...p, at: 215 })
  const target = { ...p, x: 0.9, at: 290 }
  show(target)
  step(performance.now() + 15)
  expect(draw.mock.lastCall![0]!.x).toBeGreaterThan(0.3)
  step(performance.now() + 55)
  expect(draw.mock.lastCall![0]!.x).toBeCloseTo(0.9)
  show(null)
  expect(draw).toHaveBeenLastCalledWith(null)
})
it("glides between steady fast samples and snaps to the final point or a fresh gesture", () => {
  vi.useFakeTimers()
  const draw = vi.fn<(point: typeof p | null) => void>()
  let step: FrameRequestCallback = () => undefined
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    step = fn
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", vi.fn<() => void>())
  const show = smoothCursor(draw)
  show(p)
  vi.advanceTimersByTime(20)
  show({ ...p, x: 0.4, at: 220 })
  step(performance.now() + 10)
  expect(draw.mock.lastCall![0]?.x).toBeCloseTo(0.35)
  vi.advanceTimersByTime(20)
  show({ ...p, x: 0.5, at: 240 })
  step(performance.now() + 10)
  expect(draw.mock.lastCall![0]?.x).toBeCloseTo(0.45)
  step(performance.now() + 20)
  expect(draw.mock.lastCall![0]?.x).toBe(0.5)
  const fresh = { ...p, at: 260, since: 260 }
  show(fresh)
  expect(draw).toHaveBeenLastCalledWith(fresh)
})

it("round trips full 64-bit counters and ordered fragments, refusing cross-generation and partial frames", () => {
  const n = 9007199254740995n
  expect(readCounter(counter(n))).toBe(n)
  expect(() => counter(-1n)).toThrow("out of range")
  expect(() => readCounter(new Uint8Array(8).fill(255))).toThrow("counter")
  expect(hex(id(gen))).toBe(gen)
  expect(() => id("wrong")).toThrow("generation")
  const body = new Uint8Array(140001).fill(7)
  const chunks = [...frames({ tag: tags.change, body }, gen)]
  const take = receiver(gen)
  expect(take(chunks[0]!)).toBeUndefined()
  expect(take(chunks[1]!)).toBeUndefined()
  expect(Buffer.from(take(chunks[2]!)!.body).equals(body)).toBe(true)
  expect(() => take(chunks[1]!)).toThrow("frame")
  expect(() => receiver("ff".repeat(16))(chunks[0]!)).toThrow("frame")
  expect(() => take(chunks[0]!.slice(0, 155))).toThrow("frame")
  take(chunks[0]!)
  chunks[1]![0] = tags.head
  expect(() => take(chunks[1]!)).toThrow("Interrupted")
  const malformed = chunks[0]!
  new DataView(malformed.buffer).setUint32(21, maxDocument + 5000, true)
  expect(() => receiver(gen)(malformed)).toThrow("frame")
})

it("sends a copy of JSON activity and rejects invalid updates without replacing it", async () => {
  vi.useFakeTimers()
  const { client, record, sockets } = make()
  record.open()
  await vi.advanceTimersByTimeAsync(0)
  const ws = sockets[0]!
  ws.emit(welcome)
  const metadata = { tags: ["design"], pinned: true, note: null }
  record.update({ metadata })
  metadata.tags.push("changed")
  expect(() => record.update({ selection: Infinity })).toThrow("Invalid collaboration message")
  record.update({ away: true })
  expect(JSON.parse(ws.send.mock.lastCall![0])).toEqual({
    metadata: { tags: ["design"], pinned: true, note: null },
    away: true
  })
  client.dispose()
})

it.each([
  null,
  { type: "other" },
  { ...welcome, generation: "bad" },
  { type: "state", id: 1, state: { typing: "yes" } },
  { type: "leave", id: -1 },
  { type: "signals", active: 1, watching: 2 },
  { type: "join", member: { ...other, name: false } },
  { type: "join", member: { ...other, color: 3 } },
  { type: "roster", members: {} },
  { type: "roster", members: [other, { ...other, position: [256] }] },
  { type: "roster", members: [{ ...other, position: false }] }
])("reconnects without publishing a partial roster on malformed control frame %j", async (frame) => {
  vi.useFakeTimers()
  const { client, record, sockets } = make()
  record.open()
  await vi.advanceTimersByTimeAsync(0)
  const ws = sockets[0]!
  ws.emit(welcome)
  ws.emit(frame)
  expect(record.snapshot()).toMatchObject({ connection: "reconnecting", visibleOthers: [] })
  client.dispose()
})
