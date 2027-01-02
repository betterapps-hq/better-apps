// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { z } from "zod"
import { invoice, setup } from "../test/app.js"
import { browser } from "../test/browser.js"
import { limits } from "./limits.js"

const tick = async (ms = 120) => vi.advanceTimersByTimeAsync(ms)
const nothing = { selectedRows: [], activeField: null }
/** More messages at once than a room takes before it closes a connection. */
const flood = 3000

/** Hides or shows the tab, as switching to another one does. */
function setHidden(isHidden: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(isHidden)
  document.dispatchEvent(new Event("visibilitychange"))
}
const use = () => window.dispatchEvent(new Event("keydown"))

/** Two people on one record, in two browsers. */
async function together(rules: Parameters<typeof setup>[0] = {}) {
  const server = setup(rules)
  const [ada, bob] = [browser(server, { userId: "ada" }), browser(server, { userId: "bob" })]
  const [adas, bobs] = [ada.presence.record(invoice), bob.presence.record(invoice)]
  const leave = { ada: adas.open(), bob: bobs.open() }
  await tick()
  return { server, ada, bob, adas, bobs, leave, seen: () => bobs.store.getSnapshot().others[0] }
}

/** Waits until a page asks to join again, which it does at a random moment. */
async function renewal(page: ReturnType<typeof browser>) {
  const before = page.joins()
  while (page.joins() === before) {
    await tick(500)
  }
}

/** Cuts a page's connection without the page hearing about it, as when its tab or its computer slept. */
function cut(page: ReturnType<typeof browser>) {
  const socket = page.sockets.at(-1) as (typeof page.sockets)[number]
  socket.dispatchEvent = () => true
  socket.send = () => undefined
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-05T09:00:00Z") })
  vi.spyOn(document, "hasFocus").mockReturnValue(false)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("joining", () => {
  it("shows who's there once the room answers", async () => {
    const server = setup()
    const { presence } = browser(server, { userId: "ada" })
    const record = presence.record(invoice)
    expect(presence.record({ ...invoice })).toBe(record)
    expect(record.store.getSnapshot()).toEqual({
      me: null,
      others: [],
      sends: null,
      connection: "connecting",
      cursorTransport: "managed",
      error: null
    })
    record.open()
    await tick()
    expect(record.store.getSnapshot()).toMatchObject({
      me: { name: "Ada Lovelace", userId: "ada", status: "present", metadata: null },
      others: [],
      connection: "open",
      sends: { cursors: true }
    })
    await server.enter({ userId: "bob" })
    await tick()
    expect(record.store.getSnapshot().others).toMatchObject([{ name: "Bob Babbage" }])
  })

  it("holds one connection until everything on the page let go", async () => {
    const { ada, adas, leave, bobs } = await together()
    const again = adas.open()
    leave.ada()
    leave.ada()
    await tick()
    expect(ada.sockets).toHaveLength(1)
    expect(bobs.store.getSnapshot().others).toHaveLength(1)
    // Another view takes over at once, as when a page's layout changes.
    again()
    const last = adas.open()
    await tick()
    expect(ada.sockets).toHaveLength(1)
    last()
    await tick()
    expect(bobs.store.getSnapshot().others).toEqual([])
    expect(adas.store.getSnapshot()).toMatchObject({ me: null, others: [], connection: "connecting" })
  })

  it("stops when it's refused, until someone else signs in", async () => {
    const server = setup()
    const { presence, become, joins } = browser(server, { userId: "gus" })
    const record = presence.record(invoice)
    record.open()
    await tick(300_000)
    expect(record.store.getSnapshot()).toMatchObject({ connection: "refused", me: null, error: { code: "NOT_FOUND" } })
    expect(joins()).toBe(1)
    become({ userId: "ada" })
    presence.reset()
    await tick()
    expect(record.store.getSnapshot()).toMatchObject({ connection: "open", me: { userId: "ada" }, error: null })
  })

  it("asks again about once a minute while the room is full", async () => {
    const server = setup({ maxConnections: 2 })
    const [one] = [await server.enter({ userId: "bob" }), await server.enter({ userId: "bob" })]
    const { presence, joins } = browser(server, { userId: "ada" })
    const record = presence.record(invoice)
    record.open()
    await tick(45_000)
    expect(record.store.getSnapshot()).toMatchObject({ connection: "refused", error: { code: "LIMIT_EXCEEDED" } })
    expect(joins()).toBe(1)
    one.close()
    await tick(30_000)
    expect(record.store.getSnapshot()).toMatchObject({ connection: "open", error: null })
  })

  it("joins as the next person after a reset, without the last one's values", async () => {
    const { ada, adas, bobs } = await together()
    adas.start(nothing)
    adas.update({ activeField: "due" })
    await tick()
    ada.become({ userId: "ann" })
    ada.presence.reset()
    expect(adas.store.getSnapshot().me).toBeNull()
    await tick()
    expect(bobs.store.getSnapshot().others).toMatchObject([{ userId: "ann", metadata: nothing }])
  })
})

describe("getting over trouble", () => {
  it("keeps showing people for a while after a drop, and comes back with everything it shared", async () => {
    const { ada, adas, bobs } = await together()
    adas.start(nothing)
    adas.update({ activeField: "due" })
    bobs.shareCursor(() => ({ kind: "element", value: { selector: "#a" } }))
    bobs.type("thread")
    await tick()
    expect(adas.cursors.getSnapshot()).toHaveLength(1)
    ada.network.fail = () => new Response("Bad gateway", { status: 502 })
    ada.sockets[0]?.close()
    await tick()
    expect(adas.store.getSnapshot()).toMatchObject({ connection: "reconnecting", others: [{}], me: { userId: "ada" } })
    expect(adas.cursors.getSnapshot()).toEqual([])
    expect(adas.typing.getSnapshot()).toEqual([])
    await tick(30_000)
    expect(adas.store.getSnapshot()).toMatchObject({ connection: "reconnecting", others: [], error: null })
    ada.network.fail = null
    window.dispatchEvent(new Event("online"))
    await tick()
    expect(adas.store.getSnapshot()).toMatchObject({ connection: "open", others: [{ userId: "bob" }] })
    expect(adas.cursors.getSnapshot()).toHaveLength(1)
    expect(bobs.store.getSnapshot().others).toMatchObject([{ metadata: { activeField: "due" } }])
  })

  it("waits longer after each failure", async () => {
    const server = setup()
    const { presence, network, joins } = browser(server, { userId: "ada" })
    network.fail = () => {
      throw new Error("Offline")
    }
    presence.record(invoice).open()
    await tick(8000)
    const early = joins()
    expect(early).toBeGreaterThanOrEqual(3)
    await tick(300_000)
    expect(joins() - early).toBeLessThan(25)
    expect(presence.record(invoice).store.getSnapshot()).toMatchObject({ connection: "reconnecting", error: null })
  })

  it("notices a connection that stopped answering", async () => {
    const { ada, adas } = await together()
    // The page's messages no longer reach the room, and nothing closes.
    vi.spyOn(ada.sockets[0] as { send(data: string): void }, "send").mockReturnValue(undefined)
    await tick(61_000)
    await tick(2000)
    expect(ada.sockets.length).toBeGreaterThan(1)
    expect(adas.store.getSnapshot().connection).toBe("open")
  })

  it("checks access again halfway through, without anyone seeing a gap", async () => {
    const { ada, adas, bobs } = await together({ accessTtl: 180 })
    adas.start(nothing)
    await tick()
    const [id] = bobs.store.getSnapshot().others.map((person) => person.id)
    const changes = vi.fn<() => void>()
    bobs.store.subscribe(changes)
    adas.store.subscribe(changes)
    await tick(600_000)
    expect(ada.sockets.length).toBeGreaterThan(5)
    expect(bobs.store.getSnapshot().others).toMatchObject([{ id, metadata: nothing }])
    // Each of them is away once after five minutes, and nothing else ever changes.
    expect(changes.mock.calls.length).toBeLessThanOrEqual(4)
  })

  it("leaves as soon as a check says someone may no longer join", async () => {
    let isAllowed = true
    const { adas, bobs } = await together({
      accessTtl: 180,
      canJoin: ({ actor }) => actor.userId !== "ada" || isAllowed
    })
    isAllowed = false
    await tick(100_000)
    expect(adas.store.getSnapshot()).toMatchObject({ connection: "refused", error: { code: "FORBIDDEN" }, others: [] })
    expect(bobs.store.getSnapshot().others).toEqual([])
  })

  it("joins again after the app disconnects it, when it still may", async () => {
    const { server, adas } = await together()
    await server.api.disconnect(invoice)
    await tick(10)
    expect(adas.store.getSnapshot().connection).toBe("reconnecting")
    await tick(6000)
    expect(adas.store.getSnapshot()).toMatchObject({ connection: "open", others: [{ userId: "bob" }] })
  })

  it("waits its random moment after a room closes everyone, even while someone uses the page", async () => {
    const { server, ada, adas } = await together()
    await tick(60_000)
    const before = ada.joins()
    await server.api.disconnect(invoice)
    for (let moves = 0; moves < 90; moves += 1) {
      use()
      await tick(10)
    }
    expect(ada.joins()).toBe(before)
    await tick(2500)
    expect(ada.joins()).toBe(before + 1)
    expect(adas.store.getSnapshot().connection).toBe("open")
  })

  it("gives its place to a newer tab, and takes it back when it's used", async () => {
    const { server, adas } = await together()
    for (let count = 0; count < 10; count += 1) {
      await server.enter({ userId: "ada" })
    }
    await tick()
    expect(adas.store.getSnapshot()).toMatchObject({ connection: "refused", error: { code: "REPLACED" } })
    await tick(300_000)
    expect(adas.store.getSnapshot().connection).toBe("refused")
    use()
    await tick()
    expect(adas.store.getSnapshot().connection).toBe("open")
  })

  it("waits to be used when a newer tab took its place before the room welcomed it", async () => {
    const server = setup()
    for (let count = 0; count < 9; count += 1) {
      const tab = await server.enter({ userId: "ada" })
      tab.send({ used: true })
    }
    const bob = await server.enter({ userId: "bob" })
    await tick()
    const { presence, sockets } = browser(server, { userId: "ada" })
    const record = presence.record(invoice)
    // Pages just heard something, so the room gathers what follows for a moment, its welcome included.
    bob.send({ status: "away" })
    await tick(1)
    record.open()
    await tick(5)
    expect(sockets).toHaveLength(1)
    expect(record.store.getSnapshot().connection).toBe("connecting")
    await server.enter({ userId: "ada" })
    await tick(60_000)
    expect(record.store.getSnapshot()).toMatchObject({ connection: "refused", error: { code: "REPLACED" } })
    expect(sockets).toHaveLength(1)
    use()
    await tick()
    expect(record.store.getSnapshot().connection).toBe("open")
  })

  it("waits a while when the room closed it for sending too much before it was welcomed", async () => {
    const server = setup()
    const { presence, sockets } = browser(server, { userId: "ada" })
    const record = presence.record(invoice)
    record.open()
    await tick(5)
    for (let sent = 0; sent < flood; sent += 1) {
      sockets[0]?.send("{}")
    }
    await tick(4000)
    expect(record.store.getSnapshot()).toMatchObject({ connection: "refused", error: { code: "RATE_LIMITED" } })
    expect(sockets).toHaveLength(1)
    await tick(10_000)
    expect(record.store.getSnapshot()).toMatchObject({ connection: "open", error: null })
    expect(sockets).toHaveLength(2)
  })

  it.each(["being answered", "opening"])(
    "waits to be used when a newer tab takes its place with a renewal %s",
    async (step) => {
      const { server, ada, adas } = await together({ accessTtl: 180 })
      const release = step === "being answered" ? ada.hold() : null
      ada.network.isStuck = step === "opening"
      await renewal(ada)
      for (let count = 0; count < 10; count += 1) {
        await server.enter({ userId: "ada" })
      }
      await tick()
      const opened = ada.sockets.length
      expect(adas.store.getSnapshot()).toMatchObject({ connection: "refused", error: { code: "REPLACED" } })
      ada.network.isStuck = false
      release?.()
      await tick(60_000)
      expect(ada.sockets).toHaveLength(opened)
      expect(adas.store.getSnapshot()).toMatchObject({ connection: "refused", error: { code: "REPLACED" } })
      use()
      await tick()
      expect(adas.store.getSnapshot().connection).toBe("open")
    }
  )

  it("waits a while when the room closes it for sending too much during a renewal", async () => {
    const { ada, adas } = await together({ accessTtl: 180 })
    const release = ada.hold()
    await renewal(ada)
    for (let sent = 0; sent < flood; sent += 1) {
      ada.sockets[0]?.send("{}")
    }
    await tick()
    release()
    await tick(4000)
    expect(ada.sockets).toHaveLength(1)
    expect(adas.store.getSnapshot()).toMatchObject({ connection: "refused", error: { code: "RATE_LIMITED" } })
    await tick(10_000)
    expect(ada.sockets).toHaveLength(2)
    expect(adas.store.getSnapshot()).toMatchObject({ connection: "open", error: null })
  })
})

describe("coming back to a page", () => {
  it("shares again within seconds when its connection died without a word while it was hidden", async () => {
    const { ada, adas, bobs, seen } = await together()
    adas.start(nothing)
    setHidden(true)
    await tick(30_000)
    cut(ada)
    await tick(20_000)
    setHidden(false)
    use()
    adas.update({ activeField: "due" })
    adas.type("thread")
    await tick(5000)
    expect(seen()).toMatchObject({ status: "present", metadata: { activeField: "due" } })
    adas.type("thread")
    await tick()
    expect(bobs.typing.getSnapshot()).toHaveLength(1)
    expect(ada.sockets).toHaveLength(2)
  })

  it("shares again within seconds of being used when the whole computer slept", async () => {
    const { ada, adas, seen } = await together()
    adas.start(nothing)
    await tick(30_000)
    cut(ada)
    // Nothing on the page runs while the computer sleeps, and its clock goes on.
    vi.setSystemTime(Date.now() + 600_000)
    for (let moves = 0; moves < 50; moves += 1) {
      use()
      await tick(100)
    }
    adas.update({ activeField: "due" })
    await tick()
    expect(seen()).toMatchObject({ status: "present", metadata: { activeField: "due" } })
    expect(ada.sockets).toHaveLength(2)
  })

  it("keeps a connection that still works", async () => {
    const { ada, adas } = await together()
    const states: string[] = []
    adas.store.subscribe(() => states.push(adas.store.getSnapshot().connection))
    for (let count = 0; count < 5; count += 1) {
      setHidden(true)
      await tick(50_000)
      setHidden(false)
      use()
      await tick(10_000)
    }
    expect(ada.sockets).toHaveLength(1)
    expect(new Set(states)).toEqual(new Set(["open"]))
  })

  it("asks to join again when the answer to a request was lost", async () => {
    const server = setup()
    const { presence, network, joins } = browser(server, { userId: "ada" })
    network.fail = async () => new Promise<Response>(() => undefined)
    const record = presence.record(invoice)
    record.open()
    await tick(10_000)
    expect(joins()).toBe(1)
    network.fail = null
    await tick(7000)
    expect(record.store.getSnapshot()).toMatchObject({ connection: "open", error: null })
  })

  it("tries at once, and then only now and then, while the server can't be reached", async () => {
    const { ada, adas } = await together()
    ada.network.fail = () => {
      throw new Error("Offline")
    }
    cut(ada)
    await tick(300_000)
    const before = ada.joins()
    setHidden(false)
    await tick(10)
    expect(ada.joins()).toBe(before + 1)
    for (let moves = 0; moves < 300; moves += 1) {
      use()
      await tick(100)
    }
    expect(ada.joins() - before).toBeLessThanOrEqual(6)
    ada.network.fail = null
    window.dispatchEvent(new Event("online"))
    await tick()
    expect(adas.store.getSnapshot().connection).toBe("open")
  })
})

describe("what a page shares", () => {
  it("is its status: away after a while, or once it's hidden", async () => {
    const { seen, bobs } = await together()
    await tick(299_000)
    expect(seen()?.status).toBe("present")
    await tick(2000)
    expect(seen()?.status).toBe("away")
    use()
    await tick()
    expect(seen()?.status).toBe("present")
    expect(bobs.store.getSnapshot().me?.status).toBe("present")
    setHidden(true)
    await tick()
    expect(seen()?.status).toBe("away")
    setHidden(false)
    await tick()
    expect(seen()?.status).toBe("present")
  })

  it("follows the app's own away times", async () => {
    const { seen } = await together({ awayAfter: { idle: false, hidden: 60 } })
    // Within the first minutes, so no access check sends the status again by itself.
    setHidden(true)
    await tick(59_000)
    expect(seen()?.status).toBe("present")
    await tick(2000)
    expect(seen()?.status).toBe("away")
    setHidden(false)
    await tick(3_600_000)
    expect(seen()?.status).toBe("present")
  })

  it("doesn't count a page moving under a still mouse as using it", async () => {
    const { seen } = await together()
    const move = (screenX: number) =>
      window.dispatchEvent(Object.assign(new Event("pointermove"), { screenX, screenY: 0 }))
    move(1)
    for (let count = 0; count < 11; count += 1) {
      await tick(30_000)
      move(1)
    }
    expect(seen()?.status).toBe("away")
    move(2)
    await tick()
    expect(seen()?.status).toBe("present")
  })

  it("is its own values, changed a key at a time", async () => {
    const { adas, seen } = await together()
    adas.update({ activeField: "due" })
    await tick()
    // The schema needs both keys, so a page shares starting values first.
    expect(adas.store.getSnapshot()).toMatchObject({
      me: { metadata: null },
      connection: "open",
      error: { code: "INVALID_INPUT", issues: [{ path: ["selectedRows"] }] }
    })
    adas.start(nothing)
    adas.update({ activeField: "due" })
    expect(adas.store.getSnapshot().me?.metadata).toEqual({ selectedRows: [], activeField: "due" })
    adas.start({ selectedRows: ["ignored"], activeField: null })
    await tick()
    expect(adas.store.getSnapshot().error).toBeNull()
    expect(seen()?.metadata).toEqual({ selectedRows: [], activeField: "due" })
  })

  it("takes back a change the room refused, and keeps the ones around it", async () => {
    const { adas, seen } = await together()
    adas.start(nothing)
    await tick()
    adas.update({ activeField: 7 as never })
    await tick(60)
    adas.update({ selectedRows: ["row-1"] })
    await tick(300)
    const mine = { selectedRows: ["row-1"], activeField: null }
    expect(adas.store.getSnapshot()).toMatchObject({ me: { metadata: mine } })
    expect(seen()?.metadata).toEqual(mine)
    adas.update({ selectedRows: ["x".repeat(5000)] })
    expect(adas.store.getSnapshot()).toMatchObject({ me: { metadata: mine }, error: { code: "INVALID_INPUT" } })
  })

  it("takes back starting values the room refused, which it answers before its welcome", async () => {
    const server = setup()
    const record = browser(server, { userId: "ada" }).presence.record(invoice)
    record.start({ selectedRows: [], activeField: 7 as never })
    record.open()
    await tick()
    expect(record.store.getSnapshot()).toMatchObject({
      me: { metadata: null },
      connection: "open",
      error: { code: "INVALID_INPUT", issues: [{ path: ["activeField"] }] }
    })
    record.update(nothing)
    await tick()
    expect(record.store.getSnapshot()).toMatchObject({ me: { metadata: nothing }, error: null })
  })

  it("reaches others when their values are worked out from it, even though those have other names", async () => {
    const metadata = z
      .object({ first: z.string(), last: z.string() })
      .transform(({ first, last }) => ({ displayName: `${first} ${last}` }))
    const { adas, bobs, seen } = await together({ metadata, sends: { metadata: ["displayName"] } })
    // The test app's own schema types these values, and this room has another.
    const own = adas as unknown as Record<"start" | "update", (values: Record<string, string>) => void>
    own.start({ first: "Ada", last: "Byron" })
    await tick()
    expect(seen()?.metadata).toEqual({ displayName: "Ada Byron" })
    own.update({ last: "Lovelace" })
    await tick()
    expect(seen()?.metadata).toEqual({ displayName: "Ada Lovelace" })
    const changes = vi.fn<() => void>()
    bobs.store.subscribe(changes)
    own.update({ note: "Nobody else sees this" })
    await tick()
    expect(changes).not.toHaveBeenCalled()
  })

  it("reaches a room that only begins to send it as this page joins", async () => {
    const server = setup({ sends: ({ connections }) => ({ metadata: connections >= 2 }) })
    const ada = await server.enter({ userId: "ada" })
    await tick(6000)
    const record = browser(server, { userId: "bob" }).presence.record(invoice)
    record.start({ ...nothing, activeField: "due" })
    record.open()
    await tick(300)
    expect(record.store.getSnapshot().sends?.metadata).toBe(true)
    expect(ada.others()[0]?.metadata).toEqual({ ...nothing, activeField: "due" })
  })

  it("is sent again when it comes back on", async () => {
    const { server, adas, seen, bobs } = await together({
      sends: ({ connections }) => ({ cursors: connections <= 2, metadata: connections <= 2 })
    })
    adas.start(nothing)
    adas.shareCursor(() => ({ kind: "element", value: { selector: "#a" } }))
    await tick()
    expect(bobs.cursors.getSnapshot()).toHaveLength(1)
    const extra = await server.enter({ userId: "bob" })
    await tick(5100)
    expect(bobs.cursors.getSnapshot()).toEqual([])
    expect(seen()?.metadata).toBeNull()
    adas.update({ activeField: "due" })
    expect(adas.store.getSnapshot().me?.metadata).toEqual({ selectedRows: [], activeField: "due" })
    extra.close()
    await tick(5200)
    expect(bobs.cursors.getSnapshot()).toHaveLength(1)
    expect(seen()?.metadata).toEqual({ selectedRows: [], activeField: "due" })
  })

  it("comes from the tab in use", async () => {
    const { server, adas, seen } = await together()
    adas.start(nothing)
    const other = await server.enter({ userId: "ada" })
    other.send({ used: true, metadata: { seq: 1, value: { ...nothing, activeField: "other-tab" } } })
    await tick()
    expect(seen()?.metadata).toMatchObject({ activeField: "other-tab" })
    use()
    await tick()
    expect(seen()?.metadata).toEqual(nothing)
  })

  it("comes from the tab in use even after the room dropped the message that said so", async () => {
    const { server, ada, adas, seen } = await together()
    adas.start(nothing)
    const other = await server.enter({ userId: "ada" })
    other.send({ used: true, metadata: { seq: 1, value: { ...nothing, activeField: "other-tab" } } })
    await tick()
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    // A slow network can deliver a lot at once, and the room drops what's far past a page's share.
    for (let sent = 0; sent < 300; sent += 1) {
      ada.sockets.at(-1)?.send("{}")
    }
    use()
    await tick()
    expect(seen()?.metadata).toMatchObject({ activeField: "other-tab" })
    await tick(4000)
    expect(seen()?.metadata).toEqual(nothing)
  })

  it("is one message for everything that changed, at most as often as the room allows", async () => {
    const { ada, adas } = await together()
    const send = vi.spyOn(ada.sockets[0] as { send(data: string): void }, "send")
    for (let count = 0; count < 100; count += 1) {
      adas.shareCursor(() => ({ kind: "element", value: { selector: `#n${count}` } }))
      adas.update({ ...nothing, activeField: String(count) })
      await tick(10)
    }
    expect(send.mock.calls.length).toBeLessThanOrEqual(limits.defaultRate.page + 1)
    const last = JSON.parse(send.mock.lastCall?.[0] ?? "") as object
    expect(last).toMatchObject({ cursor: {}, metadata: {} })
  })
})

describe("a cursor", () => {
  it("says when the mouse was there, and when it started to move", async () => {
    const { ada, adas } = await together()
    const send = vi.spyOn(ada.sockets[0] as { send(data: string): void }, "send")
    const start = performance.now()
    for (const ms of [0, 40, 80, 500, 540]) {
      await tick(start + ms - performance.now())
      adas.shareCursor(() => ({ kind: "element", value: { selector: `#at-${ms}` } }))
      await tick(30)
    }
    const times = send.mock.calls.flatMap(([data]) => {
      const { cursor } = JSON.parse(data) as { cursor?: { at: number; since: number } }
      return cursor ? [[cursor.at - start, cursor.since - start]] : []
    })
    expect(times).toEqual([
      [0, 0],
      [40, 0],
      [80, 0],
      [500, 500],
      [540, 500]
    ])
  })
})

describe("typing", () => {
  it("shows until four seconds after the last key, or until it stops", async () => {
    const { adas, bobs, leave } = await together()
    const where = () => bobs.typing.getSnapshot().map((each) => each.where)
    for (let count = 0; count < 20; count += 1) {
      adas.type("thread")
      await tick(300)
      expect(where()).toEqual(["thread"])
    }
    await tick(4000)
    expect(where()).toEqual([])
    adas.type()
    await tick()
    expect(where()).toEqual([""])
    adas.stopTyping("elsewhere")
    await tick()
    expect(where()).toEqual([""])
    adas.stopTyping()
    await tick()
    expect(where()).toEqual([])
    adas.type("thread")
    await tick()
    leave.ada()
    await tick()
    expect(where()).toEqual([])
    expect(adas.typing.getSnapshot()).toEqual([])
  })
})
