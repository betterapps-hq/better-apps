import { expect, it, vi, afterEach } from "vite-plus/test"
import * as Y from "yjs"
import { fixture } from "../test/room.js"
import { initial } from "./operations.js"
import { counter, join, tags } from "./wire.js"
import { array, documentOf, map, richText, text } from "./yjs.js"

const fields = { title: text(), data: map(), list: array(), content: richText() }
function load() {
  const room = fixture(fields)
  room.connect()
  room.base()
  return room
}
afterEach(() => {
  vi.useRealTimers()
})

it("retains the editor binding but starts a new writer when permission returns", () => {
  const r = load()
  const editor = new Y.Doc()
  const stop = r.doc.bind(editor)
  const old = editor.clientID
  editor.getText("title").insert(0, "first")
  r.save()
  for (const canEdit of [false, true]) {
    r.disconnect()
    r.welcome.canEdit = canEdit
    r.connect()
    r.base()
    expect(r.doc.status().canEdit).toBe(canEdit)
  }
  expect(editor.clientID).not.toBe(old)
  editor.getText("title").insert(5, " again")
  const { batch } = r.save()
  expect(new DataView(batch.buffer, batch.byteOffset).getBigUint64(16, true)).toBe(1n)
  expect(Y.decodeUpdate(batch.slice(24)).structs[0]?.id.client).toBe(editor.clientID)
  expect(r.server.getText("title").toString()).toBe("first again")
  stop()
  r.close()
})

it("keeps one unsent batch when a bound writer holds Backspace, preserving the in-flight edit", async () => {
  const r = load()
  const doc = new Y.Doc()
  const stop = r.doc.bind(doc)
  const text = doc.getText("title")
  text.insert(0, "Keep" + "x".repeat(45))
  const initial = r.doc.flush()
  for (let i = 0; i < 45; i++) {
    text.delete(text.length - 1, 1)
  }
  expect(r.doc.status().pending).toBe(2)
  const saved = r.doc.flush()
  r.save()
  expect(await initial).toMatchObject({ revision: 1n })
  expect(r.server.getText("title").length).toBe(49)
  r.save()
  expect(await saved).toMatchObject({ revision: 2n })
  expect(r.server.getText("title").toString()).toBe("Keep")
  expect(r.doc.status().pending).toBe(0)
  r.remote((d) => d.getText("title").insert(4, "!"))
  expect(text.toString()).toBe("Keep!")
  stop()
  doc.destroy()
  r.close()
})

it("loads shared fields once and resolves each flush at its own receipt", async () => {
  const r = fixture(fields)
  const d = r.doc
  expect(documentOf(r.room)).toBe(d)
  expect(d.read("title")).toEqual({ state: "loading" })
  expect(d.entry("data", "unknown")).toEqual({ state: "loading" })
  expect(() => d.snapshot()).toThrow("Document operation failed")
  const ready = d.ready()
  r.connect()
  r.base()
  expect(await ready).toMatchObject({ revision: 0n })
  expect(await d.flush()).toMatchObject({ revision: 0n })
  const notify = vi.fn<() => void>()
  const off = d.subscribe(notify, { field: "title" })
  const firstKey = vi.fn<() => void>()
  const offKey = d.subscribe(firstKey, { field: "data", path: ["one"] })
  const value = { nested: [1] }
  d.transact(({ title, data, list }) => {
    title.insert(0, "A😀B")
    data.set("one", null)
    data.set("two", value)
    list.insert(0, [value, "X"])
    expect(list.get(1)).toBe("X")
    expect(data.get("one")).toBeNull()
  })
  value.nested.push(2)
  expect(d.read("list")).toEqual({ state: "present", value: [{ nested: [1] }, "X"] })
  expect(d.read("data")).toEqual({ state: "present", value: { one: null, two: { nested: [1] } } })
  const first = d.flush()
  d.transact(({ list, data }) => {
    list.delete(1, 1)
    data.delete("two")
    expect(list.length).toBe(1)
  })
  const second = d.flush()
  expect(d.entry("data", "one")).toEqual({ state: "present", value: null })
  expect(d.entry("data", "two")).toEqual({ state: "missing" })
  expect(d.status()).toMatchObject({ state: "saving", pending: 2 })
  expect(r.outbound).toHaveLength(1)
  r.save()
  expect(await first).toMatchObject({ revision: 1n })
  expect(d.status().pending).toBe(1)
  r.save()
  expect(await second).toMatchObject({ revision: 2n })
  expect(notify).toHaveBeenCalledOnce()
  expect(firstKey).toHaveBeenCalledOnce()
  offKey()
  off()
  r.close()
  expect(() => d.snapshot()).toThrow("Document operation failed")
})
it("keeps grouped undo local and never echoes a peer change", () => {
  const r = load()
  for (const c of ["A", "B"]) {
    r.doc.transact(({ title }) => title.insert(title.length, c), { group: "letters" })
    r.save()
  }
  r.remote((s) => s.getText("title").insert(2, "C"))
  expect(r.outbound).toHaveLength(0)
  expect(r.doc.undo()).toBe(true)
  r.save()
  expect(r.doc.read("title")).toMatchObject({ value: "C" })
  expect(r.doc.redo()).toBe(true)
  r.save()
  expect(r.server.getText("title").toString()).toBe("ABC")
  r.close()
})
it("edits a structured paragraph and preserves its attributes and formatting on reload", () => {
  const seed = initial({ subjectType: "page", subjectId: "1", organizationId: null }, fields, {
    initialize(_, f) {
      f.content.insert(0, [
        {
          kind: "element",
          name: "paragraph",
          attributes: { level: 2 },
          children: [{ kind: "text", text: "Ship today." }]
        }
      ])
    }
  })
  const r = fixture(fields, seed)
  r.connect()
  r.base()
  r.doc.transact(({ content }) => {
    expect(content.length).toBe(1)
    const p = content.get(0)
    if (p?.kind !== "element") {
      throw new Error("paragraph")
    }
    p.removeAttribute("level")
    p.setAttribute("lang", "en")
    const t = p.get(0)
    if (t?.kind !== "text") {
      throw new Error("text")
    }
    t.insert(5, "it ")
    t.format(0, 4, { bold: true })
    t.delete(4, 1)
    t.insert(4, " ")
    content.insert(1, [{ kind: "element", name: "footer", children: [] }])
    content.delete(1, 1)
  })
  r.save()
  const check = new Y.Doc()
  const result = r.doc.read("content")
  if (result.state !== "present") {
    throw new Error("load")
  }
  Y.applyUpdate(check, result.value)
  expect(check.getXmlFragment("content").toString()).toContain('<paragraph lang="en"><bold>Ship </bold>it today.')
  r.close()
})
it("replays the exact original change when a receipt disappears even with a matching heartbeat", async () => {
  vi.useFakeTimers()
  const r = load()
  r.doc.transact(({ title }) => title.insert(0, "hello"))
  const flush = r.doc.flush()
  const { batch, receipt } = r.save(true)
  r.disconnect()
  expect(r.doc.status().state).toBe("offline")
  r.connect()
  r.base()
  expect(r.next(tags.change)).toEqual(batch)
  r.packet(tags.head, counter(1n))
  vi.advanceTimersByTime(30001)
  r.base()
  expect(r.next(tags.change)).toEqual(batch)
  r.packet(tags.saved, receipt)
  expect(await flush).toMatchObject({ revision: 1n })
  r.packet(tags.saved, receipt)
  expect(r.doc.read("title")).toMatchObject({ value: "hello" })
  r.packet(tags.head, counter(3n))
  expect(r.doc.status().state).toBe("offline")
  r.close()
})
it("recovers a committed unknown outcome after write access is lost and isolates the dependent edit", async () => {
  const r = load()
  r.doc.transact(({ title }) => title.insert(0, "mine"))
  r.save(true)
  r.doc.transact(({ title }) => title.insert(4, "?"))
  const flush = r.doc.flush()
  r.welcome.canEdit = false
  r.disconnect()
  r.connect()
  await expect(flush).rejects.toMatchObject({ problem: "denied", outcome: { kind: "unresolved" } })
  await vi.waitFor(() => expect(r.outbound).toHaveLength(1))
  expect(r.next(tags.retire)).toHaveLength(56)
  expect(r.doc.recoverySnapshot()).toBeInstanceOf(Uint8Array)
  r.packet(tags.retired, join(r.writer, counter(1n), Uint8Array.of(1), counter(1n)))
  r.base()
  expect(r.doc.status()).toMatchObject({ state: "blocked", outcome: { kind: "committed" }, pending: 1 })
  expect(r.doc.read("title")).toMatchObject({ value: "mine" })
  await expect(r.doc.ready()).resolves.toEqual(r.doc.status().confirmed)
  await expect(r.doc.flush()).rejects.toMatchObject({ problem: "denied" })
  const discarded = r.doc.discardPending()
  r.base()
  await discarded
  expect(r.doc.recoverySnapshot()).toBeNull()
  expect(() => r.doc.undo()).toThrow("Document operation failed")
  r.close()
})
it("only records deletions from writer batches when remote formatting overlaps edits", () => {
  const source = new Y.Doc()
  const line = new Y.XmlText()
  source.getXmlFragment("content").insert(0, [line])
  line.insert(0, "Test")
  const seed = Y.encodeStateAsUpdate(source)
  function edit(id: number, run: (text: Y.XmlText) => void) {
    const branch = new Y.Doc()
    branch.clientID = id
    Y.applyUpdate(branch, seed)
    const text = branch.getXmlFragment("content").get(0)
    if (!(text instanceof Y.XmlText)) {
      throw new Error("Expected a text node.")
    }
    run(text)
    const change = Y.encodeStateAsUpdate(branch, Y.encodeStateVector(source))
    branch.destroy()
    return change
  }
  const bold = (text: Y.XmlText) => text.format(0, 1, { bold: true })
  const r = fixture(fields, seed)
  r.connect()
  r.base()
  r.packet(tags.applied, join(counter(1n), edit(2, bold)))
  r.packet(tags.applied, join(counter(2n), edit(3, bold)))
  expect(Y.decodeUpdate(r.doc.snapshot()).ds.clients.size).toBe(0)
  const deletion = edit(4, (text) => text.delete(0, 1))
  r.packet(tags.applied, join(counter(3n), deletion))
  expect(Y.decodeUpdate(r.doc.snapshot()).ds.clients).toEqual(Y.decodeUpdate(deletion).ds.clients)
  expect(r.outbound).toHaveLength(0)
  source.destroy()
  r.close()
})
it("repairs a missed remote revision before accepting later changes", () => {
  const r = load()
  r.packet(tags.head, counter(1n))
  expect(r.doc.status().state).toBe("offline")
  const open = r.next(tags.open)
  expect(open[0]).toBe(1)
  const server = new Y.Doc()
  server.getText("title").insert(0, "remote")
  r.packet(tags.base, join(Uint8Array.of(1), counter(1n), r.writer, counter(900000n), Y.encodeStateAsUpdate(server)))
  expect(r.doc.read("title")).toEqual({ state: "present", value: "remote" })
  r.packet(tags.applied, join(counter(1n), Y.encodeStateAsUpdate(server)))
  expect(r.doc.status().confirmed?.revision).toBe(1n)
  expect(r.outbound).toHaveLength(0)
  server.destroy()
  r.close()
})
it("keeps an unsaved draft private when sign-out interrupts a save", async () => {
  const r = load()
  r.doc.transact(({ title }) => title.insert(0, "Private"))
  const pending = r.doc.flush()
  r.close()
  await expect(pending).rejects.toMatchObject({ problem: "denied", outcome: { kind: "unresolved" } })
  expect(() => r.doc.snapshot()).toThrow("denied")
  expect(r.doc.recoverySnapshot()).toBeNull()
  expect(r.doc.status()).toMatchObject({ canRead: false, canEdit: false, pending: 0 })
})
it("prevents partial writes, mutated aliases and edits through expired handles", () => {
  const r = load()
  let escaped: () => void = () => undefined
  r.doc.transact(({ title }) => {
    title.insert(0, "A😀B")
    escaped = () => title.insert(1, "!")
  })
  expect(escaped).toThrow("closed")
  r.save()
  expect(() =>
    r.doc.transact(({ title }) => {
      title.insert(0, "part")
      title.insert(6, "split")
    })
  ).toThrow("boundary")
  expect(r.outbound.some((x) => x.tag === tags.change)).toBe(false)
  expect(r.doc.status().state).toBe("blocked")
  r.close()
})
it("rejects invalid JSON and text before publication", () => {
  for (const edit of [
    () => NaN,
    () => Array(2),
    () => "\ud800",
    () => new Date(),
    () => ({
      get secret() {
        return true
      }
    })
  ]) {
    const r = load()
    expect(() => r.doc.transact(({ data }) => data.set("bad", edit() as number))).toThrow(
      /JSON|array|Unicode|Accessors/
    )
    r.close()
  }
})
it("refuses generation changes and refuses a mismatched schema", async () => {
  const r = load()
  r.welcome.generation = "ff".repeat(16)
  r.connect()
  await expect(r.doc.ready()).rejects.toMatchObject({ problem: "generation" })
  const other = fixture(fields)
  other.welcome.schema = []
  other.connect()
  expect(other.doc.status().problem).toEqual("schema")
})
