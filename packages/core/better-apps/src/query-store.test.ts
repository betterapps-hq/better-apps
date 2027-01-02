import { describe, expect, it, vi } from "vite-plus/test"
import {
  BetterAppsClientError,
  createQueryStore,
  parseQueryKey,
  queryKey,
  type QueryOptions,
  type QueryState
} from "./client.js"

type Data = Record<string, unknown>

function deferred<Value>() {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function setup() {
  const read = vi.fn<QueryOptions<"list" | "item">["read"]>()
  const queries = createQueryStore<"list" | "item", string>({
    read,
    page: (name) => (name === "list" ? { rows: "items" } : undefined)
  })
  return { read, queries }
}

const input = { limit: 1 }
const page = (id: string, cursor: string | null) => ({ items: [{ id }], cursor })

describe("shared reads", () => {
  it("shares equivalent filters and reuses the original input when the caller changes its object", async () => {
    const { read, queries } = setup()
    const filter = { search: 'a,"b"]', from: new Date("2027-01-02T00:00:00Z"), limit: undefined }
    const same = { from: "2027-01-02T00:00:00.000Z", search: filter.search }
    expect(parseQueryKey(queryKey("item", filter))).toStrictEqual({ name: "item", input: same })
    read.mockResolvedValue({ id: 1 })
    const hide = queries.show("item", filter)
    filter.search = "changed"
    await queries.load("item", same)
    expect(read).toHaveBeenCalledTimes(1)
    expect(queries.find("item", filter)).toBeUndefined()
    expect(queries.find("list", same)).toBeUndefined()
    expect(queries.store.getSnapshot().reads[queryKey("item", same)]?.data).toEqual({ id: 1 })
    queries.refresh()
    await queries.load("item", same)
    expect(read.mock.calls.map(([, request]) => request)).toEqual([same, same])
    hide()
  })

  it("refreshes the visible rows in one request and keeps the new cursor and totals", async () => {
    const { read, queries } = setup()
    const rows = (start: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: start + i }))
    read
      .mockResolvedValueOnce({ items: rows(0, 20), cursor: "next", total: 55 })
      .mockResolvedValueOnce({ items: rows(20, 20), cursor: "old", total: 55 })
      .mockResolvedValueOnce({ items: rows(1, 40), cursor: "fresh", total: 54 })
    await queries.load("list", {})
    await queries.loadMore("list", {})
    await queries.load("list", {})
    expect(read.mock.calls.map(([, request]) => request)).toEqual([{}, { cursor: "next" }, { limit: 40 }])
    expect(queries.find("list", {})?.data).toEqual({ items: rows(1, 40), cursor: "fresh", total: 54 })
  })

  it("reads a whole range in bounded pages and keeps the first row for each feature-defined identity", async () => {
    const read = vi.fn<QueryOptions<"events">["read"]>()
    const queries = createQueryStore({
      read,
      page: () => ({ rows: "events", all: true, idOf: (row) => row.date })
    })
    const first = { id: "series", date: "Monday" }
    const next = { id: "series", date: "Tuesday" }
    read
      .mockResolvedValueOnce({ events: [first], cursor: "next", title: "Week" })
      .mockResolvedValueOnce({ events: [{ ...first, id: "duplicate" }, next], cursor: null })
    await queries.load("events", { week: 1 })
    expect(read.mock.calls.map(([, request]) => request)).toEqual([
      { week: 1, limit: 100 },
      { week: 1, limit: 100, cursor: "next" }
    ])
    expect(queries.find("events", { week: 1 })?.data).toEqual({ events: [first, next], cursor: null, title: "Week" })
  })

  it("shares a poll and follows its cursor once, even when the next page overlaps", async () => {
    const { read, queries } = setup()
    const refresh = deferred<Data>()
    read
      .mockResolvedValueOnce(page("old", "old cursor"))
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce(page("current", "after duplicate"))
      .mockResolvedValueOnce(page("next", null))
    const hide = queries.show("list", input)
    await queries.load("list", input)
    queries.refresh()
    queries.refresh()
    const one = queries.loadMore("list", input)
    const two = queries.loadMore("list", input)
    expect(read).toHaveBeenCalledTimes(2)
    refresh.resolve({ ...page("current", "new cursor"), count: 2 })
    await Promise.all([one, two])
    expect(read.mock.calls.map(([, request]) => request.cursor)).toEqual([
      undefined,
      undefined,
      "new cursor",
      "after duplicate"
    ])
    expect(queries.find("list", input)?.data).toEqual({
      items: [{ id: "current" }, { id: "next" }],
      cursor: null,
      count: 2
    })
    hide()
  })

  it.each([new Error("offline"), new BetterAppsClientError("INTERNAL_ERROR", "unavailable", { status: 500 })])(
    "keeps a list on $message, but clears it when access is refused",
    async (failure) => {
      const { read, queries } = setup()
      const first = page("old", "old cursor")
      const denied = new BetterAppsClientError("FORBIDDEN", "Denied", { status: 403 })
      read.mockResolvedValueOnce(first).mockRejectedValueOnce(failure).mockRejectedValueOnce(denied)
      await queries.load("list", input)
      await Promise.all([queries.load("list", input), queries.loadMore("list", input)])
      expect(queries.find("list", input)).toMatchObject({ state: "error", data: first, error: failure })
      await queries.load("list", input)
      expect(queries.find("list", input)).toMatchObject({ state: "error", data: null, error: denied })
    }
  )

  it.each([
    ["UNAUTHENTICATED", 401],
    ["FORBIDDEN", 403],
    ["NOT_FOUND", 404]
  ] as const)("clears related reads on %s and ignores their late responses", async (code, status) => {
    const late = deferred<Data>()
    const denied = new BetterAppsClientError(code, "Denied", { status })
    const read = vi.fn<QueryOptions<"list">["read"]>()
    const queries = createQueryStore({
      read,
      accessKey: (_, input) => String(input.id)
    })
    const visible = { id: 1, month: 1 }
    const hidden = { id: 1, month: 2 }
    const other = { id: 2, month: 1 }
    read.mockResolvedValue({ value: "original" })
    const hide = queries.show("list", visible)
    await Promise.all([visible, hidden, other].map((input) => queries.load("list", input)))
    read.mockReturnValueOnce(late.promise).mockRejectedValueOnce(denied)
    const refresh = queries.load("list", visible)
    await queries.load("list", { id: 1, month: 3 })
    expect(queries.find("list", visible)).toMatchObject({ state: "error", error: denied, data: null, isLoading: false })
    expect(queries.find("list", hidden)).toBeUndefined()
    late.resolve({ value: "outdated" })
    await refresh
    expect(queries.find("list", visible)?.data).toBeNull()
    expect(queries.find("list", other)?.data).toEqual({ value: "original" })
    hide()
  })

  it.each([
    ["INTERNAL_ERROR", 401, 401],
    ["FORBIDDEN", 0, 403],
    ["NOT_FOUND", 0, 404]
  ] as const)("passes the same refusal to related reads for %s", async (code, status, expected) => {
    const read = vi.fn<QueryOptions<"list" | "item">["read"]>()
    const queries = createQueryStore({
      read,
      accessKey: (name, _, refusal) => (refusal.name === "list" && refusal.status === expected ? "shared" : name)
    })
    read.mockResolvedValueOnce({}).mockRejectedValueOnce(new BetterAppsClientError(code, "Denied", { status }))
    await queries.load("item", { id: 1 })
    await queries.load("list", {})
    expect(queries.find("item", { id: 1 })).toBeUndefined()
  })

  it("discards a late answer and queued page when another person opens the same list", async () => {
    const { read, queries } = setup()
    const late = deferred<Data>()
    const current = page("current", "new cursor")
    read
      .mockResolvedValueOnce(page("first", "old cursor"))
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(current)
    queries.show("list", input)
    await queries.load("list", input)
    queries.refresh()
    const more = queries.loadMore("list", input)
    queries.reset()
    await queries.load("list", input)
    late.resolve(page("late", "outdated"))
    await more
    expect(read).toHaveBeenCalledTimes(3)
    expect(queries.find("list", input)?.data).toEqual(current)
  })

  it("shares a read until its last subscriber leaves, then stops polling it", async () => {
    const { queries, read } = setup()
    read.mockResolvedValue({ id: 1 })
    const first = queries.show("item", { id: 1 })
    const last = queries.show("item", { id: 1 })
    await queries.load("item", { id: 1 })
    expect(read).toHaveBeenCalledTimes(1)
    first()
    queries.refresh()
    await queries.load("item", { id: 1 })
    expect(read).toHaveBeenCalledTimes(2)
    last()
    await Promise.resolve()
    queries.refresh()
    expect(read).toHaveBeenCalledTimes(2)
    expect(queries.find("item", { id: 1 })?.isStale).toBe(true)
  })

  it("publishes the changed rows and all visible refreshes together before subscribers can poll", async () => {
    const { queries, read } = setup()
    const first = { id: 1 }
    const second = { id: 2 }
    const hidden = { id: 3 }
    read.mockImplementation(async (_, item) => item)
    const leaveFirst = queries.show("item", first)
    const leaveSecond = queries.show("item", second)
    await Promise.all([first, second, hidden].map((item) => queries.load("item", item)))
    read.mockClear()
    const snapshots: QueryState[] = []
    const stop = queries.store.subscribe(() => {
      snapshots.push(queries.store.getSnapshot())
      if (snapshots.length === 1) {
        queries.refresh()
      }
    })
    queries.invalidate((item) => ({ ...item, changed: true }))
    stop()
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]?.reads).toMatchObject({
      [queryKey("item", first)]: { data: { id: 1, changed: true }, isLoading: true, isStale: false },
      [queryKey("item", second)]: { data: { id: 2, changed: true }, isLoading: true, isStale: false },
      [queryKey("item", hidden)]: { data: { id: 3, changed: true }, isLoading: false, isStale: true }
    })
    await Promise.all([queries.load("item", first), queries.load("item", second)])
    expect(read.mock.calls.map(([, item]) => item)).toEqual([first, second])
    expect(queries.find("item", first)?.data).toEqual(first)
    leaveFirst()
    leaveSecond()
  })

  it("clears a locally removed item in the same update without fetching it", async () => {
    let removed = false
    const gone = new BetterAppsClientError("NOT_FOUND", "Gone", { status: 404 })
    const read = vi.fn<QueryOptions<"item">["read"]>().mockResolvedValue({ id: 1 })
    const queries = createQueryStore({ read, errorFor: () => (removed ? gone : undefined) })
    const leave = queries.show("item", {})
    await queries.load("item", {})
    const shown: unknown[] = []
    const stop = queries.store.subscribe(() => shown.push(queries.find("item", {})?.data))
    removed = true
    queries.invalidate()
    expect(shown).toEqual([null])
    expect(queries.find("item", {})?.error).toBe(gone)
    expect(read).toHaveBeenCalledTimes(1)
    stop()
    leave()
  })

  it("replaces an obsolete response after a write and only reloads visible reads", async () => {
    const { read, queries } = setup()
    const late = deferred<Data>()
    read
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ name: "hidden" })
      .mockResolvedValueOnce({ name: "saved" })
    const hide = queries.show("item", { id: 1 })
    const old = queries.load("item", { id: 1 })
    await queries.load("item", { id: 2 })
    queries.invalidate((data) => ({ ...data, changed: true }))
    await queries.load("item", { id: 1 })
    late.resolve({ name: "obsolete" })
    await old
    expect(queries.find("item", { id: 1 })?.data).toEqual({ name: "saved" })
    expect(queries.find("item", { id: 2 })).toMatchObject({ data: { name: "hidden", changed: true }, isStale: true })
    hide()
    const leave = queries.show("item", { id: 1 })
    await Promise.resolve()
    expect(queries.find("item", { id: 1 })?.isStale).toBe(false)
    leave()
    await Promise.resolve()
    expect(queries.find("item", { id: 1 })?.isStale).toBe(true)
    expect(read).toHaveBeenCalledTimes(3)
  })
})

describe("shared writes", () => {
  it("deduplicates even when a subscriber immediately repeats the pending write", async () => {
    const { queries } = setup()
    const send = vi.fn<() => Promise<string>>(async () => "saved")
    const write = () => queries.write("save", ["one"], send)
    const stop = queries.store.subscribe(() => {
      stop()
      void write()
    })
    await write()
    expect(send).toHaveBeenCalledTimes(1)
    expect(queries.store.getSnapshot().pending).toEqual([])
  })

  it("keeps a record pending until all distinct changes finish", async () => {
    const { queries } = setup()
    const other = deferred<string>()
    const second = queries.write("two", ["id"], () => other.promise)
    await queries.write("one", ["id"], async () => "first")
    expect(queries.store.getSnapshot().pending).toEqual(["id"])
    other.resolve("done")
    await second
    expect(queries.store.getSnapshot().pending).toEqual([])
  })

  it("never releases the next person's pending write when the old request finishes", async () => {
    const { queries } = setup()
    const old = deferred<string>()
    const current = deferred<string>()
    const send = vi.fn<() => Promise<string>>(() => current.promise)
    const previous = queries.write("same", ["id"], () => old.promise)
    queries.reset()
    const next = queries.write("same", ["id"], send)
    old.resolve("previous")
    await previous
    const repeat = queries.write("same", ["id"], send)
    expect(queries.store.getSnapshot()).toMatchObject({ person: 1, pending: ["id"] })
    current.resolve("current")
    expect(await Promise.all([next, repeat])).toEqual(["current", "current"])
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("allows a retry after a synchronous failure", async () => {
    const { queries } = setup()
    await expect(
      queries.write("save", ["id"], () => {
        throw new Error("failed")
      })
    ).rejects.toThrow("failed")
    await expect(queries.write("save", ["id"], async () => "ok")).resolves.toBe("ok")
  })
})
