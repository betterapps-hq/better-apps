import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { invoice, setup, teamShare, type Page } from "../test/app.js"
import { limits, pageShare } from "./limits.js"
import type { PresenceSubjects, RoomFacts } from "./options.js"
import type { CursorPlace, JsonObject, Place, RoomMessage } from "./protocol.js"
import { createRoom, resolveSubjects, type Arrival, type RoomHost } from "./room.js"

const tick = async (ms = 60) => vi.advanceTimersByTimeAsync(ms)
const values = { selectedRows: ["row-1"], activeField: null }
const place = (selector: string): Place => ({ kind: "element", value: { selector } })
const spot = (selector: string): CursorPlace => ({ ...place(selector), at: 20, since: 10 })
/** What a page got since the last time it was asked. */
const since = (page: Page) => page.messages.splice(0)

beforeEach(() => vi.useFakeTimers({ now: new Date("2026-01-05T09:00:00Z") }))
afterEach(() => vi.useRealTimers())

describe("a room", () => {
  it("sends cursor moves and removals only to others, but still echoes joint changes", async () => {
    const { enter } = setup()
    const ada = await enter({ userId: "ada" })
    const bob = await enter({ userId: "bob" })
    await tick()
    since(ada)
    since(bob)
    for (const cursor of [spot("#total"), null]) {
      ada.send({ cursor })
      await tick()
      expect(since(ada)).toEqual([])
      expect(since(bob)).toEqual([{ changes: [{ id: ada.me().id, cursor }] }])
    }
    ada.send({ cursor: spot("#due"), metadata: { seq: 1, value: values } })
    await tick()
    expect(ada.messages.flatMap((m) => m.changes ?? [])).toMatchObject([{ cursor: spot("#due"), metadata: values }])
    expect(ada.messages.some((m) => m.accepted === 1)).toBe(true)
  })

  it("welcomes someone with everyone's state, then tells them what changes", async () => {
    const { enter } = setup()
    const ada = await enter({ userId: "ada" })
    ada.send({ metadata: { seq: 1, value: values }, cursor: spot("#total") })
    await tick()
    const bob = await enter({ userId: "bob" })
    await tick()
    expect(bob.messages[0]).toMatchObject({
      welcome: { me: { id: bob.me().id, name: "Bob Babbage", userId: "bob" }, awayAfter: { idle: 300, hidden: 0 } },
      rate: 60,
      current: true,
      sends: { names: true, cursors: true }
    })
    expect(bob.others()).toMatchObject([
      { name: "Ada Lovelace", status: "present", metadata: values, cursor: spot("#total"), selection: null }
    ])
    since(ada)
    bob.send({ cursor: spot("#due"), status: "away" })
    bob.send({ cursor: spot("#note") })
    await tick()
    // Away hides the cursor, so all Ada hears about is the status.
    expect(since(ada)).toEqual([{ changes: [{ id: bob.me().id, status: "away" }] }])
    bob.send({ status: "present" })
    await tick()
    expect(since(ada)).toEqual([{ changes: [{ id: bob.me().id, status: "present", cursor: spot("#note") }] }])
    bob.close()
    await tick()
    expect(since(ada)).toEqual([{ left: [bob.others()[0] ? bob.me().id : ""] }])
  })

  it("shows one person once, from the tab they used last", async () => {
    const { enter } = setup()
    const bob = await enter({ userId: "bob" })
    const [first, second] = [await enter({ userId: "ada" }), await enter({ userId: "ada" })]
    first.send({ used: true, metadata: { seq: 1, value: values }, selection: place("#one") })
    second.send({ metadata: { seq: 1, value: { ...values, activeField: "due" } }, status: "away" })
    await tick()
    expect(first.me().id).toBe(second.me().id)
    expect(bob.others()).toMatchObject([{ status: "present", metadata: values, selection: place("#one") }])
    since(first)
    second.send({ used: true })
    await tick()
    expect(bob.others()).toMatchObject([{ status: "present", metadata: { activeField: "due" }, selection: null }])
    expect(since(first).at(-1)).toEqual({ current: false })
    second.close()
    await tick()
    expect(bob.others()).toMatchObject([{ metadata: values, selection: place("#one") }])
    expect(since(first).at(-1)).toEqual({ current: true })
    first.send({ status: "away" })
    await tick()
    expect(bob.others()).toMatchObject([{ status: "away" }])
    const id = first.me().id
    first.close()
    await tick()
    expect(bob.others()).toEqual([])
    const again = await enter({ userId: "ada" })
    await tick()
    expect(again.me().id).not.toBe(id)
  })

  it("passes typing on each time, and doesn't keep it for newcomers", async () => {
    const { enter } = setup()
    const [ada, bob] = [await enter({ userId: "ada" }), await enter({ userId: "bob" })]
    await tick()
    since(bob)
    for (const typing of ["thread-1", "thread-1", null]) {
      ada.send({ typing })
      await tick()
      expect(since(bob)).toEqual([{ changes: [{ id: ada.me().id, typing }] }])
    }
    ada.send({ typing: "x".repeat(300) })
    await tick()
    expect(since(bob)[0]?.changes?.[0]?.typing).toBe("x".repeat(200))
    const late = await enter({ shares: [teamShare], guest: "a" })
    await tick()
    expect(JSON.stringify(late.messages)).not.toContain('typing":"x')
  })

  it("checks shared values against the schema, and says which it refused", async () => {
    const { enter, errors } = setup()
    const [ada, bob] = [await enter({ userId: "ada" }), await enter({ userId: "bob" })]
    ada.send({ metadata: { seq: 1, value: { ...values, extra: "dropped by the schema" } } })
    ada.send({ metadata: { seq: 2, value: { selectedRows: "row-1" } } })
    ada.send({ metadata: { seq: 3, value: { ...values, selectedRows: ["x".repeat(5000)] } } })
    await tick()
    expect(since(ada).flatMap(({ accepted, rejected }) => accepted ?? rejected ?? [])).toEqual([
      1,
      {
        seq: 2,
        message: "Those values don't fit what the app shares about a person.",
        issues: [
          { message: expect.any(String), path: ["selectedRows"] },
          { message: expect.any(String), path: ["activeField"] }
        ]
      },
      { seq: 3, message: "Values shared about a person can be up to 4096 bytes as JSON." }
    ])
    expect(bob.others()).toMatchObject([{ metadata: values }])
    expect(errors).toEqual([])
  })

  it("refuses values when the schema can't check them", async () => {
    const report = vi.spyOn(console, "error").mockReturnValue(undefined)
    const schema = (validate: () => unknown) =>
      ({ "~standard": { version: 1, vendor: "test", validate } }) as unknown as undefined
    for (const validate of [
      async () => ({ value: {} }),
      () => ({ value: "text" }),
      () => {
        throw new Error("Broken")
      }
    ]) {
      const { enter } = setup({ metadata: schema(validate) })
      const ada = await enter({ userId: "ada" })
      ada.send({ metadata: { seq: 1, value: {} } })
      await tick()
      expect(ada.messages.some(({ rejected }) => rejected?.seq === 1)).toBe(true)
    }
    expect(report).toHaveBeenCalledTimes(3)
    report.mockRestore()
  })

  it("ignores what isn't a message, and the parts of one that aren't right", async () => {
    const { enter } = setup()
    const [ada, bob] = [await enter({ userId: "ada" }), await enter({ userId: "bob" })]
    await tick()
    since(bob)
    const long = { kind: "element", value: { selector: "x".repeat(2100) } }
    ada.send(JSON.stringify({ cursor: place("#a") }))
    for (const times of [{ at: 1 }, { at: 1, since: null }, { at: "1", since: 1 }, { at: 1, since: 1, more: 1 }]) {
      ada.send(JSON.stringify({ cursor: { ...place("#a"), ...times } }))
    }
    for (const sent of ["", "[]", "null", "{", JSON.stringify({ status: "away", more: "x".repeat(11_000) })]) {
      ada.send(sent)
    }
    for (const cursor of [7, {}, { kind: 1, value: {} }, { kind: "a", value: [] }, { ...long, x: 1 }, long]) {
      ada.send(JSON.stringify({ cursor, selection: cursor, status: "busy", typing: 4, metadata: { seq: "1" } }))
    }
    await tick()
    expect(since(bob)).toEqual([])
    ada.send(JSON.stringify({ cursor: 7, status: "away", id: "someone-else", name: "Bob" }))
    await tick()
    expect(since(bob)).toEqual([{ changes: [{ id: ada.me().id, status: "away" }] }])
  })
})

describe("what a room sends", () => {
  it("is only what the app turned on, even when a page sends more", async () => {
    const { enter } = setup({ sends: { names: false, images: false, status: false, metadata: false } })
    const [ada, bob] = [await enter({ userId: "ada" }), await enter({ userId: "bob" })]
    ada.send({
      status: "away",
      cursor: spot("#a"),
      selection: place("#a"),
      typing: "a",
      metadata: { seq: 1, value: values }
    })
    await tick()
    expect(bob.others()).toEqual([
      {
        id: ada.me().id,
        type: "user",
        name: null,
        image: null,
        userId: null,
        status: null,
        metadata: null,
        cursor: null,
        selection: null
      }
    ])
    expect(JSON.stringify(bob.messages)).not.toMatch(/typing":"a|Ada|accepted/)
    // Everyone still knows their own name.
    expect(ada.messages[0]?.welcome?.me.name).toBe("Ada Lovelace")
  })

  it("follows the app as people come and go, at most every five seconds", async () => {
    const sends = vi.fn<(facts: RoomFacts) => object>(({ connections, current }) => ({
      cursors: connections <= (current.cursors ? 2 : 1),
      metadata: connections <= 2 ? true : ["activeField"]
    }))
    const { enter } = setup({ sends })
    const ada = await enter({ userId: "ada" })
    ada.send({ cursor: spot("#a"), metadata: { seq: 1, value: values } })
    await tick()
    expect(sends.mock.lastCall?.[0]).toEqual({
      ...invoice,
      orgId: "acme",
      connections: 1,
      people: 1,
      current: expect.objectContaining({ names: true, metadata: true, cursors: false })
    })
    const bob = await enter({ userId: "bob" })
    await enter({ userId: "bob" })
    await tick()
    expect(sends).toHaveBeenCalledTimes(1)
    expect(bob.others()).toMatchObject([{ cursor: spot("#a"), metadata: values }])
    since(bob)
    await tick(5000)
    expect(sends).toHaveBeenCalledTimes(2)
    expect(sends.mock.lastCall?.[0]).toMatchObject({ connections: 3, people: 2, current: { cursors: true } })
    expect(since(bob)).toEqual([
      {
        sends: expect.objectContaining({ cursors: false, metadata: ["activeField"] }),
        changes: [{ id: ada.me().id, cursor: null, metadata: { activeField: null } }]
      }
    ])
    // A change to only the other keys isn't sent.
    ada.send({ metadata: { seq: 2, value: { ...values, selectedRows: ["row-2"] } } })
    await tick()
    expect(since(bob)).toEqual([])
    bob.close()
    ada.send({ cursor: spot("#b") })
    await tick(5000)
    // Two connections aren't few enough for cursors to come back on.
    expect(ada.messages.at(-1)?.sends).toMatchObject({ cursors: false, metadata: true })
    expect(ada.me().cursor).toBeNull()
  })

  it("is only who's here when the app's function fails", async () => {
    const report = vi.spyOn(console, "error").mockReturnValue(undefined)
    const answers = [
      () => {
        throw new Error("Broken")
      },
      async () => ({ cursors: true }),
      () => ({ cursor: true }),
      () => null
    ]
    for (const sends of answers) {
      const { enter } = setup({ sends: sends as never })
      const ada = await enter({ userId: "ada" })
      await tick()
      expect(Object.values(ada.messages[0]?.sends ?? {})).toEqual(Array.from({ length: 8 }, () => false))
    }
    expect(report).toHaveBeenCalledTimes(answers.length)
    report.mockRestore()
  })
})

describe("a room's limits", () => {
  it("hold a room to its size, and guests to half of it", async () => {
    const { enter, refusal, connect, open } = setup({ maxConnections: 4 })
    const guest = (digit: string) => ({ shares: [teamShare], guest: digit })
    const [one] = [await enter(guest("a")), await enter({ userId: "ann" })]
    // Someone who signed in without saying who they are counts as a guest.
    expect(await refusal(guest("c"))).toBe("LIMIT_EXCEEDED")
    const waiting = await connect({ userId: "ada" })
    await enter({ userId: "bob" })
    expect(await refusal({ userId: "gus", shares: [teamShare] })).toBe("LIMIT_EXCEEDED")
    // Joining again from the same tab takes its place, even in a full room.
    const renewed = await connect({ userId: "bob" }, { tab: "same" }).catch((error: unknown) => error)
    expect(renewed).toBeInstanceOf(Error)
    one.close()
    await tick()
    expect(await refusal(guest("c"))).toBeNull()
    expect((await open(waiting)).closedWith()).toBeNull()
  })

  it("let a tab join again in a full room, and keep what it shared", async () => {
    const { enter } = setup({ maxConnections: 2 })
    const [ada, bob] = [await enter({ userId: "ada" }, { tab: "one" }), await enter({ userId: "bob" })]
    ada.send({ metadata: { seq: 1, value: values }, cursor: spot("#a"), status: "away" })
    await tick()
    since(bob)
    const again = await enter({ userId: "ada" }, { tab: "one" })
    await tick()
    expect(ada.messages.at(-1)).toEqual({ closing: "RENEWED" })
    expect(ada.closedWith()).toBe(4002)
    expect(again.me()).toMatchObject({ id: ada.me().id, metadata: values, status: "away" })
    // Nobody else sees a gap.
    expect(since(bob)).toEqual([])
  })

  it("close the tab someone used longest ago for their eleventh", async () => {
    const { enter } = setup()
    const tabs: Page[] = []
    for (let count = 0; count < limits.connectionsPerPerson; count += 1) {
      tabs.push(await enter({ userId: "ada" }))
      await tick(1)
    }
    tabs[0]?.send({ used: true })
    await tick()
    await enter({ userId: "ada" })
    await tick()
    expect(tabs.map((tab) => tab.closedWith())).toEqual([null, 4001, ...Array.from({ length: 8 }, () => null)])
    expect(tabs[1]?.messages.at(-1)).toEqual({ closing: "REPLACED" })
  })

  it("pass a change on at once, then gather what follows", async () => {
    const { enter } = setup()
    const [ada, bob] = [await enter({ userId: "ada" }), await enter({ userId: "bob" })]
    await tick(1000)
    const heard = bob.messages.length
    const move = (x: number) => ada.send({ cursor: spot(`#at-${x}`) })
    move(0.1)
    await tick(2)
    expect(bob.messages).toHaveLength(heard + 1)
    move(0.2)
    await tick(3)
    move(0.3)
    await tick(3)
    expect(bob.messages).toHaveLength(heard + 1)
    await tick(10)
    expect(bob.messages).toHaveLength(heard + 2)
    expect(bob.others()).toMatchObject([{ cursor: spot("#at-0.3") }])
  })

  it("send as often as the app lets them", async () => {
    const { enter } = setup({ maxRate: { page: 30, room: 40 } })
    const ada = await enter({ userId: "ada" })
    await tick()
    await enter({ userId: "bob" })
    await tick()
    expect(ada.messages.flatMap(({ rate }) => rate ?? [])).toEqual([30, 20])
  })

  it("send each page at most 20 messages a second once the room fills", async () => {
    const { enter } = setup({ maxConnections: 60 })
    const pages: Page[] = []
    for (const userId of ["ada", "bob", "ann"] as const) {
      for (let count = 0; count < limits.connectionsPerPerson; count += 1) {
        pages.push(await enter({ userId }))
      }
    }
    await tick(1000)
    const [ada] = pages
    const last = pages.at(-1)
    last?.messages.splice(0)
    for (let index = 0; index < 100; index += 1) {
      pages[index % 5]?.send({ typing: `place ${index}` })
      await tick(10)
    }
    expect(ada?.closedWith()).toBeNull()
    expect(last?.messages.length).toBeGreaterThan(15)
    expect(last?.messages.length).toBeLessThanOrEqual(21)
  })

  it("take back the unused ticket of a tab they close for a newer one", async () => {
    const { connect, open, enter } = setup()
    const oldest = await enter({ userId: "ada" }, { tab: "oldest" })
    const renewal = await connect({ userId: "ada" }, { tab: "oldest" })
    await tick(1)
    for (let count = 0; count < limits.connectionsPerPerson; count += 1) {
      await enter({ userId: "ada" })
    }
    await tick()
    expect(oldest.closedWith()).toBe(4001)
    expect((await open(renewal)).closedWith()).toBe(1006)
  })

  it("count unused tickets, which work once and for a minute", async () => {
    const { connect, open, refusal } = setup({ maxConnections: 2 })
    const first = await connect({ userId: "ada" }, { tab: "one" })
    const second = await connect({ userId: "ada" }, { tab: "one" })
    await connect({ userId: "bob" })
    expect(await refusal({ userId: "gus", shares: [teamShare] })).toBe("LIMIT_EXCEEDED")
    expect((await open(first)).closedWith()).toBe(1006)
    const page = await open(second)
    expect(page.closedWith()).toBeNull()
    expect((await open(second)).closedWith()).toBe(1006)
    page.ping()
    await tick(61_000)
    expect(await refusal({ userId: "gus", shares: [teamShare] })).toBeNull()
  })

  it("don't count a ticket whose minute is over, even before the room has cleaned up", async () => {
    const { connect, refusal } = setup({ maxConnections: 2 })
    await connect({ userId: "ada" })
    await connect({ userId: "bob" })
    expect(await refusal({ userId: "gus", shares: [teamShare] })).toBe("LIMIT_EXCEEDED")
    // Time passes without the room's alarm, which can come late.
    vi.setSystemTime(Date.now() + limits.ticketMs + 1000)
    expect(await refusal({ userId: "gus", shares: [teamShare] })).toBeNull()
  })

  it("refuse someone who asks to join more than 30 times a minute", async () => {
    const { refusal } = setup()
    for (let count = 0; count < limits.joinsPerMinute; count += 1) {
      expect(await refusal({ userId: "ada" }, { tab: "one" })).toBeNull()
    }
    expect(await refusal({ userId: "ada" }, { tab: "one" })).toBe("RATE_LIMITED")
    expect(await refusal({ userId: "bob" })).toBeNull()
    await tick(60_000)
    expect(await refusal({ userId: "ada" }, { tab: "one" })).toBeNull()
  })

  it("drop what goes far past a page's share, ask for it again, and close one that keeps going", async () => {
    const { enter } = setup()
    const [ada, bob] = [await enter({ userId: "ada" }), await enter({ userId: "bob" })]
    await tick()
    const burst = (from: number, count: number) => {
      for (let index = from; index < from + count; index += 1) {
        ada.send({ cursor: spot(`#n${index}`) })
      }
    }
    const most = limits.defaultRate.page * limits.overShare
    burst(0, most + 40)
    await tick()
    expect(bob.others()).toMatchObject([{ cursor: spot(`#n${most - 1}`) }])
    since(ada)
    await tick(3100)
    expect(since(ada)).toContainEqual({ resend: true })
    ada.send({ cursor: spot("#latest") })
    await tick()
    expect(bob.others()).toMatchObject([{ cursor: spot("#latest") }])
    for (let second = 0; second < 5; second += 1) {
      burst(0, most * 4)
      await tick(1000)
    }
    expect(ada.closedWith()).toBe(4004)
    expect(ada.messages.at(-1)).toEqual({ closing: "RATE_LIMITED" })
  })

  it("hear every page that keeps to its share, even one below a message a second", async () => {
    const { enter } = setup({ maxConnections: 60, maxRate: { room: 10 } })
    const members = ["bob", "ada", "ann"] as const
    const [bob] = await Promise.all(members.map((userId) => enter({ userId })))
    const guests: Page[] = []
    for (const guest of "0123456789") {
      guests.push(await enter({ shares: [teamShare], guest }))
    }
    for (const userId of members) {
      for (let count = 1; count < limits.connectionsPerPerson; count += 1) {
        await enter({ userId })
      }
    }
    expect(pageShare({ page: 60, room: 10 }, 40)).toBe(0.25)
    for (const selector of ["#one", "#two", "#three", "#four"]) {
      await tick(4000)
      for (const guest of guests) {
        guest.send({ cursor: spot(selector) })
      }
      await tick()
      const seen = bob?.others().filter(({ cursor }) => cursor?.value.selector === selector)
      expect(seen).toHaveLength(guests.length)
    }
    expect(guests.flatMap(({ messages }) => messages.filter(({ resend }) => resend))).toEqual([])
    expect(guests.map((guest) => guest.closedWith())).toEqual(guests.map(() => null))
  })

  it("share out how often pages send as the room fills", async () => {
    expect([0, 1, 8, 25, 50, 100].map((count) => pageShare(limits.defaultRate, count))).toEqual([60, 60, 60, 20, 10, 5])
    const { enter } = setup({ maxConnections: 60 })
    const ada = await enter({ userId: "ada" })
    await tick()
    for (const [index, userId] of (["ada", "bob", "ann"] as const).entries()) {
      for (let count = index === 0 ? 1 : 0; count < 10; count += 1) {
        await enter({ userId })
      }
    }
    await tick()
    expect(ada.messages.flatMap(({ rate }) => rate ?? [])).toEqual([60, 500 / 30])
  })
})

describe("a connection's time", () => {
  it("runs out after `accessTtl`, counted from when access was checked", async () => {
    const { enter, connect, open, api } = setup({ accessTtl: 180 })
    const ada = await enter({ userId: "ada" })
    await tick()
    expect(ada.messages[0]?.welcome?.expiresIn).toBe(180_000 - 50)
    const late = await connect({ userId: "bob" })
    await tick(30_000)
    const bob = await open(late)
    for (let second = 0; second < 149; second += 30) {
      ada.ping()
      bob.ping()
      await tick(30_000)
    }
    expect(ada.closedWith()).toBe(4003)
    expect(bob.closedWith()).toBe(4003)
    expect(await api.list(invoice)).toEqual([])
  })

  it("ends after two minutes without a ping", async () => {
    const { enter } = setup()
    const [ada, bob] = [await enter({ userId: "ada" }), await enter({ userId: "bob" })]
    for (let count = 0; count < 7; count += 1) {
      ada.ping()
      await tick(30_000)
    }
    expect(ada.closedWith()).toBeNull()
    expect(bob.closedWith()).toBe(1001)
    expect(ada.others()).toEqual([])
  })

  it("ignores what an ended connection sends", async () => {
    const { enter } = setup({ accessTtl: 180 })
    const ada = await enter({ userId: "ada" })
    await tick()
    vi.setSystemTime(Date.now() + 200_000)
    const metadata: { seq: number; value: JsonObject } = { seq: 1, value: values }
    ada.send({ metadata })
    await Promise.resolve()
    await Promise.resolve()
    expect(ada.closedWith()).toBe(4003)
    expect(ada.messages.some(({ accepted }) => accepted)).toBe(false)
  })
})

describe("a room that slept", () => {
  /** What outlives a room's memory: its storage, and its open sockets with what was saved with each. */
  function sleeper(subjects: PresenceSubjects = { invoice: { sends: { cursors: true } } }) {
    interface Socket {
      state: Uint8Array | null
      messages: RoomMessage[]
      code: number | null
    }
    const store = new Map<string, unknown>()
    const sockets: Socket[] = []
    const alarms: number[] = []
    const host: RoomHost<Socket> = {
      sockets: () => sockets.filter(({ code }) => code === null),
      send: (socket, message) => void socket.messages.push(JSON.parse(message) as RoomMessage),
      close: (socket, code) => void (socket.code = code),
      save: (socket, state) => void (socket.state = state),
      load: (socket) => socket.state,
      lastPing: () => null,
      store: {
        entries: () => [...store],
        put: (key, value) => void store.set(key, structuredClone(value)),
        remove: (key) => void store.delete(key)
      },
      clear: () => store.clear(),
      setAlarm: (at) => void alarms.push(at),
      onError: (error) => {
        throw error
      }
    }
    const arrival = (userId: string, tab = userId): Arrival => ({
      key: `user:${userId}`,
      type: "user",
      name: userId,
      image: null,
      userId,
      limited: false,
      tab,
      checkedAt: Date.now(),
      ttl: 900_000
    })
    const ref = { ...invoice, orgId: "acme" }
    const start = (rules = subjects) => {
      const room = createRoom(host, resolveSubjects(rules))
      const enter = (userId: string, tab?: string): Socket => {
        const answer = room.join(ref, arrival(userId, tab))
        const socket: Socket = { state: null, messages: [], code: null }
        const isIn = room.open("ticket" in answer ? answer.ticket : "", () => {
          sockets.push(socket)
          return socket
        })
        if (!isIn) {
          throw new Error(JSON.stringify(answer))
        }
        return socket
      }
      return { ...room, enter }
    }
    return { start, store, alarms, arrival, ref }
  }

  it("picks up where it left off, without telling pages again", async () => {
    const { start } = sleeper()
    const before = start()
    const ada = before.enter("ada")
    before.message(ada, JSON.stringify({ cursor: spot("#a"), status: "away" }))
    await tick()
    ada.messages.splice(0)
    const after = start()
    await tick(5000)
    expect(ada.messages).toEqual([])
    expect(after.list()).toMatchObject([{ name: "ada", status: "away" }])
    const bob = after.enter("bob")
    after.message(ada, JSON.stringify({ status: "present" }))
    await tick()
    expect(bob.messages[0]?.people).toMatchObject([{ name: "ada", cursor: spot("#a") }, { name: "bob" }])
  })

  it("tells pages how often they may send when others left while it slept", async () => {
    const { start } = sleeper()
    const before = start()
    const pages = Array.from({ length: 100 }, (_, index) => before.enter(`user-${index}`))
    await tick()
    const [stays, ...others] = pages
    expect(stays?.messages.at(-1)).toMatchObject({ rate: 5 })
    stays?.messages.splice(0)
    for (const socket of others) {
      socket.code = 1000
    }
    start()
    await tick()
    expect(stays?.messages).toEqual([{ rate: 60 }])
  })

  it("tells pages about a connection that closed before it woke", async () => {
    const { start } = sleeper()
    const before = start()
    const [ada, bob, tab] = [before.enter("ada"), before.enter("bob"), before.enter("bob", "second")]
    before.message(tab, JSON.stringify({ used: true, cursor: spot("#a") }))
    await tick()
    const id = before.list()[1]?.id
    ada.messages.splice(0)
    bob.messages.splice(0)
    // The host drops a closing socket first, and wakes the room for it after.
    tab.code = 1000
    const after = start()
    after.closed(tab)
    await tick()
    expect(ada.messages.splice(0)).toEqual([{ changes: [{ id, cursor: null }] }])
    expect(bob.messages.at(-1)).toEqual({ current: true })
    bob.code = 1000
    const later = start()
    later.closed(bob)
    await tick()
    expect(ada.messages.splice(0)).toEqual([{ left: [id] }])
    expect(later.list()).toMatchObject([{ name: "ada" }])
  })

  it("says nothing more about a connection it ended itself", async () => {
    const { start } = sleeper()
    const room = start()
    const [ada, bob] = [room.enter("ada"), room.enter("bob")]
    await tick()
    room.disconnect("bob")
    await tick()
    expect(ada.messages.at(-1)).toHaveProperty("left")
    ada.messages.splice(0)
    start().closed(bob)
    await tick()
    expect(ada.messages).toEqual([])
  })

  it("keeps tickets and disconnects", async () => {
    const { start, arrival, ref } = sleeper()
    const checked = arrival("ada")
    const { ticket } = start().join(ref, checked) as { ticket: string }
    const socket = { state: null, messages: [], code: null }
    expect(start().open(ticket, () => socket)).toBe(true)
    await tick()
    start().disconnect("ada")
    await tick()
    expect(start().join(ref, checked)).toEqual({ refused: "OUTDATED" })
    expect(start().join(ref, arrival("bob"))).toMatchObject({ ticket: expect.any(String) })
  })

  it("closes a connection it can't read, and everyone when the record type is gone", async () => {
    const { start } = sleeper()
    const room = start()
    const [ada, bob] = [room.enter("ada"), room.enter("bob")]
    await tick()
    ada.state = new TextEncoder().encode('{"id":1}')
    expect(start().list()).toMatchObject([{ name: "bob" }])
    expect(ada.messages.at(-1)).toEqual({ closing: "ENDED" })
    expect(ada.code).toBe(4003)
    start({ order: {} })
    expect(bob.code).toBe(4003)
  })

  it("asks what to send again, since a deploy may have changed it", async () => {
    const { start } = sleeper()
    const room = start()
    const ada = room.enter("ada")
    room.message(ada, JSON.stringify({ cursor: spot("#a") }))
    await tick()
    start({ invoice: { sends: { names: false } } })
    await tick()
    expect(ada.messages.at(-1)).toMatchObject({ sends: { names: false, cursors: false }, changes: [{ name: null }] })
  })

  it("wakes every minute while someone is there, and clears up once nothing is left", async () => {
    const { start, store, alarms } = sleeper()
    const room = start()
    const began = Date.now()
    const ada = room.enter("ada")
    expect(alarms).toEqual([began + 60_000])
    await tick()
    room.closed(ada)
    expect(store.size).toBeGreaterThan(0)
    await tick(60_000)
    room.wake()
    expect(store.size).toBe(0)
    expect(alarms).toHaveLength(1)
    expect(room.list()).toEqual([])
  })
})
