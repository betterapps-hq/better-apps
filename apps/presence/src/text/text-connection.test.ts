import { BetterAppsClientError } from "better-apps/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { Doc } from "yjs"
import { ping } from "./protocol"
import { connectText, type TextStatus } from "./text-connection"
import type { OpenedText } from "./text-feature"
import type { TextLink, TextLinkEvents } from "./text-link"

const refusal = (code: "NOT_FOUND" | "RATE_LIMITED") => new BetterAppsClientError(code, "No.", { status: 400 })
const opened: OpenedText = { address: "/room", ticket: "ticket" }

/** A page with a connection whose links the test plays the room of. */
function setup(open: (signal: AbortSignal) => Promise<OpenedText> = async () => opened) {
  const doc = new Doc()
  const statuses: TextStatus[] = []
  const links: { events: TextLinkEvents; asked: string[]; close: TextLink["close"] }[] = []
  const opening = vi.fn<typeof open>(open)
  const connection = connectText({
    doc,
    open: opening,
    onStatus: (status) => statuses.push(status),
    createLink(_doc, _opened, events) {
      const link = { events, asked: [] as string[], close: vi.fn<() => void>() }
      links.push(link)
      return { ask: (message) => link.asked.push(message), close: link.close }
    }
  })
  onTestEnd.push(() => connection.stop())
  return {
    connection,
    statuses,
    links,
    opening,
    write: () => doc.getText("text").insert(0, "a"),
    async link(index = links.length - 1) {
      await vi.advanceTimersByTimeAsync(0)
      const link = links.at(index)
      if (!link) {
        throw new Error("The page hasn't connected.")
      }
      return link
    }
  }
}

const onTestEnd: (() => void)[] = []
const page = Object.assign(new EventTarget(), { visibilityState: "visible" })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("window", new EventTarget())
  vi.stubGlobal("document", page)
})
afterEach(() => {
  onTestEnd.splice(0).forEach((end) => end())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("saving", () => {
  it("says a letter is saved once the room has confirmed what was written", async () => {
    const { connection, statuses, write, link } = setup()
    const { events, asked } = await link()
    events.synced()
    events.answered("0")
    expect(statuses).toEqual(["saved"])

    write()
    write()
    expect(connection.isBehind()).toBe(true)
    await vi.advanceTimersByTimeAsync(250)
    expect(asked).toEqual(["0", "2"])
    events.answered("2")
    expect(connection.isBehind()).toBe(false)
    expect(statuses).toEqual(["saved"])
  })

  it("says it's saving only when that takes a while", async () => {
    const { statuses, write, link } = setup()
    const { events } = await link()
    events.synced()
    events.answered("0")
    write()
    await vi.advanceTimersByTimeAsync(1300)
    expect(statuses).toEqual(["saved", "saving"])
    events.answered("1")
    expect(statuses).toEqual(["saved", "saving", "saved"])
  })

  it("keeps an earlier answer from hiding that newer words aren't saved", async () => {
    const { connection, write, link } = setup()
    const { events } = await link()
    events.synced()
    write()
    await vi.advanceTimersByTimeAsync(250)
    write()
    events.answered("1")
    expect(connection.isBehind()).toBe(true)
  })

  it("confirms after a reconnect what was written without a connection", async () => {
    const { connection, statuses, links, write, link } = setup()
    const first = await link()
    first.events.synced()
    first.events.answered("0")
    first.events.gone()
    write()
    await vi.advanceTimersByTimeAsync(600)
    expect(links).toHaveLength(2)
    const second = await link()
    expect(second.asked).toEqual([])
    second.events.synced()
    expect(second.asked).toEqual(["1"])
    second.events.answered("1")
    expect(connection.isBehind()).toBe(false)
    expect(statuses).toEqual(["saved"])
  })
})

describe("finding out that a connection died", () => {
  it("checks every ten seconds, and whenever someone comes back to the page", async () => {
    const { link } = setup()
    const { events, asked } = await link()
    events.synced()
    asked.length = 0
    await vi.advanceTimersByTimeAsync(10_000)
    expect(asked).toEqual([ping.request])
    window.dispatchEvent(new Event("focus"))
    window.dispatchEvent(new Event("online"))
    page.dispatchEvent(new Event("visibilitychange"))
    expect(asked).toHaveLength(4)
  })

  it("doesn't take the answer to a check for a confirmation", async () => {
    const { connection, write, link } = setup()
    const { events } = await link()
    events.synced()
    write()
    events.answered(ping.response)
    expect(connection.isBehind()).toBe(true)
  })

  it("shows that it's reconnecting only when that takes a while", async () => {
    const { statuses, link } = setup()
    const { events } = await link()
    events.synced()
    events.answered("0")
    events.gone()
    await vi.advanceTimersByTimeAsync(999)
    expect(statuses).toEqual(["saved"])
    await vi.advanceTimersByTimeAsync(1)
    expect(statuses).toEqual(["saved", "reconnecting"])
  })
})

describe("getting in", () => {
  it("gives up when the page may not have the letter", async () => {
    const { statuses, opening } = setup(async () => Promise.reject(refusal("NOT_FOUND")))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(statuses).toEqual(["refused"])
    expect(opening).toHaveBeenCalledTimes(1)
  })

  it("waits longer after each failure, and keeps trying", async () => {
    const { statuses, opening } = setup(async () => Promise.reject(refusal("RATE_LIMITED")))
    await vi.advanceTimersByTimeAsync(3000)
    const early = opening.mock.calls.length
    expect(early).toBeGreaterThanOrEqual(2)
    expect(early).toBeLessThanOrEqual(5)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(opening.mock.calls.length).toBeLessThan(20)
    expect(statuses).toEqual([])
  })

  it("asks again when the first answer never comes", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const given = new AbortController()
      setTimeout(() => given.abort(), ms)
      return given.signal
    })
    const { opening } = setup(
      async (signal) =>
        new Promise((_done, fail) => {
          signal.addEventListener("abort", () => fail(new Error("Too slow.")))
        })
    )
    await vi.advanceTimersByTimeAsync(4600)
    expect(opening).toHaveBeenCalledTimes(2)
  })
})

it("leaves nothing running once it's stopped", async () => {
  const { connection, statuses, links, write, link, opening } = setup()
  const { events, asked } = await link()
  events.synced()
  connection.stop()
  asked.length = 0
  write()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(links[0]?.close).toHaveBeenCalledTimes(1)
  expect(asked).toEqual([])
  expect(statuses).toEqual([])
  expect(opening).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})
