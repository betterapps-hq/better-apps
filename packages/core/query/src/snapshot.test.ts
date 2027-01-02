import { expect, it, vi } from "vite-plus/test"
import { deferred } from "../test/deferred"
import {
  createRepository,
  featureSignal,
  forget,
  onFeatureReset,
  perSession,
  project,
  query,
  queryClientFor,
  reload,
  replaceData,
  resetSession,
  updatePages
} from "./index"

it("keeps the next viewer's reset listener out of a reset already in progress", () => {
  const client = {}
  const previous = featureSignal(client, "files")
  const next = vi.fn<() => void>()
  const stop = onFeatureReset(client, "files", () => {
    expect(previous.aborted).toBe(true)
    stop()
    onFeatureReset(client, "files", next)
  })
  forget(client, "files")
  expect(next).not.toHaveBeenCalled()
  expect(featureSignal(client, "files").aborted).toBe(false)
  resetSession(client)
  expect(next).toHaveBeenCalledTimes(1)
})

it("preserves uneven page sizes and discards cursors for a different window", () => {
  const previous = {
    pages: [
      { items: [1, 2], cursor: "a" },
      { items: [3], cursor: "b" }
    ],
    pageParams: [null, "a"]
  }
  const list = { items: [4, 5, 6], cursor: "b" }
  expect(updatePages(previous, list, "items")).toEqual({
    pages: [
      { items: [4, 5], cursor: "a" },
      { items: [6], cursor: "b" }
    ],
    pageParams: [null, "a"]
  })
  for (const changed of [
    { ...list, cursor: "c" },
    { ...list, items: [1] },
    { ...list, items: [] }
  ]) {
    expect(updatePages(previous, changed, "items")).toEqual({ pages: [changed], pageParams: [null] })
  }
})

it("shares workflow state for one session and retires it when the viewer changes", () => {
  const client = {}
  const first = perSession((_client, label: string) => ({ label }))
  const second = perSession(() => ({}))
  const original = first(client, "original")
  expect(first(client, "later")).toBe(original)
  expect(original.label).toBe("original")
  expect(first({}, "original")).not.toBe(original)
  expect(second(client)).not.toBe(original)
  resetSession(client)
  expect(first(client, "next")).toEqual({ label: "next" })
})

it("updates a view only for its own feature and preserves unchanged records across edits", () => {
  const client = {}
  const rows = [
    { id: "a", title: "first" },
    { id: "b", title: "second" }
  ]
  const key = ["files", "list"]
  const view = project(client, "files", (entries) => entries.map((entry) => entry.state.data as typeof rows))
  const notify = vi.fn<() => void>()
  const stop = view.snapshot.subscribe(notify)
  const empty = view.snapshot.getSnapshot()
  replaceData(client, ["labels", "list"], rows)
  expect(notify).not.toHaveBeenCalled()
  expect(view.snapshot.getSnapshot()).toBe(empty)
  replaceData(client, key, rows)
  const before = view.snapshot.getSnapshot()
  expect(before).toEqual([rows])
  expect(notify).toHaveBeenCalled()
  stop()
  notify.mockClear()
  replaceData(client, key, [
    { id: "a", title: "first" },
    { id: "b", title: "updated" }
  ])
  const after = view.snapshot.getSnapshot()
  expect(after[0]?.[0]).toBe(before[0]?.[0])
  expect(after[0]?.[1]?.title).toBe("updated")
  expect(notify).not.toHaveBeenCalled()
  resetSession(client)
  expect(view.snapshot.getSnapshot()).toEqual([])
})

it("retires queued work and subscriptions with the right feature and viewer", async () => {
  const client = {}
  const read = vi.fn<() => Promise<string>>().mockResolvedValueOnce("first").mockResolvedValueOnce("second")
  const file = query("files", "get", { read })
  const files = createRepository({ feature: "files" }).endpoints(() => ({ file }))
  const discard = vi.fn<() => void>()
  const other = vi.fn<() => void>()
  const stop = onFeatureReset(client, "files", discard)
  onFeatureReset(client, "labels", other)
  await file.run(client)
  await files.refresh(client)
  expect(await file.run(client)).toBe("second")
  files.reset(client)
  expect(discard).toHaveBeenCalledTimes(1)
  expect(other).not.toHaveBeenCalled()
  expect(queryClientFor(client).getQueryData(file.key(undefined))).toBeUndefined()
  stop()
  resetSession(client)
  resetSession(client)
  expect(discard).toHaveBeenCalledTimes(1)
  expect(other).toHaveBeenCalledTimes(1)
})

it("does not let a delayed reload overwrite a confirmed edit", async () => {
  const client = {}
  const pending = deferred<string>()
  const file = query("files", "get", { read: () => pending.promise })
  const loading = reload(client, file, undefined)
  replaceData(client, file.key(undefined), "confirmed")
  pending.resolve("obsolete")
  await expect(loading).resolves.toBe("confirmed")
  expect(await file.run(client)).toBe("confirmed")
})

it("forces a fresh load and distinguishes outages from a reset during that load", async () => {
  const client = {}
  const pending = deferred<string>()
  const read = vi
    .fn<() => Promise<string>>()
    .mockResolvedValueOnce("initial")
    .mockRejectedValueOnce(new Error("offline"))
    .mockReturnValueOnce(pending.promise)
  const file = query("files", "get", { read })
  expect(await reload(client, file, undefined)).toBe("initial")
  await expect(reload(client, file, undefined)).rejects.toThrow("offline")
  const loading = reload(client, file, undefined)
  resetSession(client)
  pending.resolve("obsolete")
  await expect(loading).rejects.toMatchObject({ code: "ABORTED" })
  expect(queryClientFor(client).getQueryData(file.key(undefined))).toBeUndefined()
})
