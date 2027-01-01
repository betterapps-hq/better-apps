import { afterEach, expect, it, vi } from "vite-plus/test"
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs"
import { ping } from "./protocol"
import { syncLink, type Synchronize } from "./syncLink"

afterEach(() => vi.useRealTimers())
const encoded = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64")
function setup() {
  vi.useFakeTimers()
  const page = new Doc()
  const exchange = vi.fn<Synchronize>(async ({ update, vector }) => {
    if (update) {
      applyUpdate(page, Buffer.from(update, "base64"))
    }
    return {
      canWrite: true,
      update: encoded(encodeStateAsUpdate(page, Buffer.from(vector, "base64"))),
      vector: encoded(encodeStateVector(page))
    }
  })
  function open(doc = new Doc()) {
    const events = {
      synced: vi.fn<() => void>(),
      gone: vi.fn<() => void>(),
      answered: vi.fn<(message: string) => void>()
    }
    const link = syncLink(doc, "page", true, exchange, events)
    return { doc, link, events }
  }
  return { page, open, exchange }
}

it("merges concurrent changes and deletions and restores them on a fresh visit", async () => {
  const { open, page } = setup()
  const ada = open(),
    grace = open()
  await vi.advanceTimersByTimeAsync(1)
  expect(ada.events.synced).toHaveBeenCalledOnce()
  ada.doc.getText().insert(0, "Ada")
  grace.doc.getText().insert(0, "Grace")
  ada.link.ask("1")
  grace.link.ask("1")
  await vi.advanceTimersByTimeAsync(800)
  const saved = page.getText().toString()
  expect(saved).toMatch(/^(AdaGrace|GraceAda)$/)
  expect(ada.doc.getText().toString()).toBe(saved)
  expect(grace.doc.getText().toString()).toBe(saved)
  expect(grace.events.answered).toHaveBeenCalledWith("1")
  grace.doc.getText().delete(0, 1)
  grace.link.ask("2")
  await vi.advanceTimersByTimeAsync(800)
  expect(ada.doc.getText().toString()).toBe(saved.slice(1))
  const next = open()
  await vi.advanceTimersByTimeAsync(1)
  expect(next.doc.getText().toString()).toBe(saved.slice(1))
  for (const tab of [ada, grace, next]) {
    tab.link.close()
  }
  expect(vi.getTimerCount()).toBe(0)
})

it("queues edits during an exchange, keeps a ping from replacing them and stops after access changes", async () => {
  const { exchange, open, page } = setup()
  const tab = open()
  await vi.advanceTimersByTimeAsync(1)
  tab.link.ask(ping.request)
  tab.doc.getText().insert(0, "A")
  tab.link.ask("1")
  tab.link.ask(ping.request)
  await vi.advanceTimersByTimeAsync(5)
  expect(page.getText().toString()).toBe("A")
  expect(tab.events.answered.mock.calls).toEqual([[ping.response], ["1"]])
  exchange.mockResolvedValueOnce({ vector: "AA==", update: "AAA=", canWrite: false })
  await vi.advanceTimersByTimeAsync(2000)
  expect(tab.events.gone).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it("does not acknowledge a failed write and resends the local change on reconnect", async () => {
  const { exchange, open, page } = setup()
  const tab = open()
  await vi.advanceTimersByTimeAsync(1)
  tab.doc.getText().insert(0, "A")
  exchange.mockRejectedValueOnce(new Error("Connection lost"))
  tab.link.ask("1")
  await vi.advanceTimersByTimeAsync(1)
  expect(tab.events.answered).not.toHaveBeenCalled()
  expect(tab.events.gone).toHaveBeenCalledOnce()
  const again = open(tab.doc)
  await vi.advanceTimersByTimeAsync(1)
  again.link.ask("1")
  await vi.advanceTimersByTimeAsync(1)
  expect(page.getText().toString()).toBe("A")
  expect(again.events.answered).toHaveBeenCalledWith("1")
  again.link.close()
})
