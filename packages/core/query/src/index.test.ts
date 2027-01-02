import { BetterAppsClientError } from "better-apps/client"
import { describe, expect, it, vi } from "vite-plus/test"
import { forget, queryClientFor, resetSession, query, refresh } from "./index"
import { mutation } from "./operations"
import { pages } from "./pages"

describe("repository sessions", () => {
  it("shares a pending read, keeps viewers separate, and refreshes only the changed record", async () => {
    const alice = {},
      bob = {}
    const read = vi.fn<(client: object, id: string) => Promise<string>>(async (_client: object, id: string) => id)
    const files = query("files", "list", { read })
    await Promise.all([files.run(alice, "a"), files.run(alice, "a"), files.run(alice, "b"), files.run(bob, "a")])
    expect(read).toHaveBeenCalledTimes(3)
    const detach = mutation("files", "detach", {
      write: async (_client, id: string) => id,
      invalidates: (id) => [files.key(id)]
    })
    await detach.run(alice, "a")
    await Promise.all([files.run(alice, "a"), files.run(alice, "b"), files.run(bob, "a")])
    expect(read).toHaveBeenCalledTimes(4)
    expect(read.mock.calls.at(-1)?.[1]).toBe("a")
  })
  it("continues an imperative first read across invalidation without fetching idle records", async () => {
    const client = {}
    const read = vi.fn<(client: object, input: string) => Promise<string>>().mockResolvedValue("current")
    const files = query("files", "list", { read })
    await files.run(client, "idle")
    let release!: (result: string) => void
    read.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      })
    )
    const loading = files.run(client, "loading")
    await refresh(client, [["files"]])
    release("old")
    await expect(loading).resolves.toBe("current")
    expect(read.mock.calls.map(([, id]) => id)).toEqual(["idle", "loading", "loading"])
  })
  it("rejects late responses from a retired session", async () => {
    const client = {}
    let finish!: (value: string) => void
    const pending = new Promise<string>((resolve) => {
      finish = resolve
    })
    const files = query("files", "list", { read: async () => pending })
    const result = files.run(client, undefined).catch(() => null)
    resetSession(client)
    finish("private")
    expect(await result).toBeNull()
    expect(queryClientFor(client).getQueryData(files.key(undefined))).toBeUndefined()
  })
  it.each([401, 403, 404, 503])("clears protected data after %i only when access was refused", async (status) => {
    const client = {}
    const read = vi.fn<(client: object, id: string) => Promise<string>>(async (_c: object, _id: string) => "private")
    const files = query("files", "list", { read, access: (id, status) => (status === 404 ? id : "files") })
    await Promise.all([files.run(client, "a"), files.run(client, "b")])
    await refresh(client, [files.key("a")])
    read.mockRejectedValueOnce(new BetterAppsClientError("HTTP_ERROR", "failed", { status }))
    await expect(files.run(client, "a")).rejects.toMatchObject({ status })
    const cache = queryClientFor(client)
    expect(cache.getQueryData(files.key("a"))).toBe(status === 503 ? "private" : undefined)
    expect(cache.getQueryData(files.key("b"))).toBe(status === 503 || status === 404 ? "private" : undefined)
  })
})

it("releases successful and failed imperative writes while the client is still in use", async () => {
  vi.useFakeTimers()
  try {
    const client = {}
    const cache = queryClientFor(client).getMutationCache()
    const error = new Error("offline")
    const write = vi
      .fn<(client: object, input: string) => Promise<string>>()
      .mockResolvedValueOnce("saved")
      .mockRejectedValueOnce(error)
    const save = mutation("drafts", "save", { write, invalidates: [] })
    const first = save.run(client, "first draft")
    expect(cache.getAll()).toHaveLength(1)
    await expect(first).resolves.toBe("saved")
    await expect(save.run(client, "second draft")).rejects.toBe(error)
    await vi.runOnlyPendingTimersAsync()
    expect(cache.getAll()).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})

it("ignores an in-flight private response after logout even when transport ignores cancellation", async () => {
  const client = {}
  const save = mutation("account", "save", {
    write: async () => {
      resetSession(client)
      return "private"
    },
    invalidates: []
  })
  await expect(save.run(client, undefined)).rejects.toMatchObject({ name: "AbortError" })
})

it("discards a late mutation result without cancelling another feature", async () => {
  const client = {}
  let resolve!: (value: string) => void
  let start!: () => void
  const gate = new Promise<string>((done) => {
    resolve = done
  })
  const started = new Promise<void>((done) => {
    start = done
  })
  const save = (feature: string) =>
    mutation(feature, "save", {
      write: async () => {
        start()
        return gate
      },
      invalidates: [[feature]]
    })
  const late = save("files").run(client, undefined)
  const other = save("labels").run(client, undefined)
  await started
  forget(client, "files")
  resolve("private")
  await expect(late).rejects.toMatchObject({ name: "AbortError" })
  await expect(other).resolves.toBe("private")
})

it("joins concurrent next page requests behind the current refresh", async () => {
  const client = {}
  const cursors: (string | null)[] = []
  const list = pages("files", "list", {
    read: async (_c, _i, _s, cursor) => {
      cursors.push(cursor)
      return { cursor: cursor ? null : String(cursors.length) }
    },
    cursor: (page) => page.cursor
  })
  await list.run(client, undefined)
  const reload = queryClientFor(client).infiniteQuery({ ...list.options(client, undefined), staleTime: 0 })
  await Promise.all([reload, list.more(client, undefined), list.more(client, undefined)])
  await list.more(client, undefined)
  expect(cursors).toEqual([null, null, "2"])
})
