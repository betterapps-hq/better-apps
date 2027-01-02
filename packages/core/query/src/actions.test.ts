import type { StandardSchemaV1 } from "better-apps"
import { BetterAppsClientError, type BetterAppsClient } from "better-apps/client"
import { it, expect, vi } from "vite-plus/test"
import { createRepository, forget, queryClientFor, refresh } from "./index"

type Action<I, O> = { input: StandardSchemaV1<I>; handler: () => Promise<O> }
type Notes = {
  id: "notes"
  actions: {
    get: Action<{ id: string }, string>
    list: Action<{ owner: string; cursor?: string }, { values: string[]; cursor: string | null }>
    update: Action<{ id: string }, string>
    remove: Action<{ id: string }, void>
    counts: Action<{ subjectType: "invoice"; subjectIds: string[] }, { values: Record<string, number | null> }>
  }
}
const notes = createRepository<Notes>({ feature: "notes" }).endpoints((b) => ({
  counts: b.batchQuery("counts", { field: "values", limit: 2 }),
  get: b.query("get"),
  list: b.infiniteQuery("list"),
  preview: b.command("get"),
  update: b.mutation("update", { invalidates: (input) => [["notes", "get", input]] }),
  remove: b.mutation("remove", { ignoreMissing: true, invalidates: (input) => [["notes", "get", input]] })
})).endpoints
const { counts } = notes
const record = (subjectId: string) => ({ subjectType: "invoice", subjectId }) as const

it("keeps request boundaries, hidden results and failures local to a batch", async () => {
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockResolvedValueOnce({ values: { a: null, b: 0 } })
      .mockRejectedValueOnce(new Error("offline"))
  }
  const reads = ["a", "b", "c"].map((id) => counts.run(client, record(id)))
  expect(await Promise.allSettled(reads)).toEqual([
    { status: "fulfilled", value: null },
    { status: "fulfilled", value: 0 },
    { status: "rejected", reason: new Error("offline") }
  ])
  expect(client.$call.mock.calls.map((call) => call[2])).toEqual([
    { subjectType: "invoice", subjectIds: ["a", "b"] },
    { subjectType: "invoice", subjectIds: ["c"] }
  ])
  await expect(counts.run({ $call: async () => ({ values: {} }) }, record("x"))).rejects.toThrow("omitted")
})

it("keeps simultaneous batches separate for different viewers", async () => {
  const first = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ values: { a: 1 } }) }
  const second = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ values: { b: null } }) }
  const results = await Promise.all([counts.run(first, record("a")), counts.run(second, record("b"))])
  expect(results).toEqual([1, null])
  expect(first.$call.mock.calls[0]?.[2]).toEqual({ subjectType: "invoice", subjectIds: ["a"] })
  expect(second.$call.mock.calls[0]?.[2]).toEqual({ subjectType: "invoice", subjectIds: ["b"] })
})

it("sends only live subjects and aborts the request once the last reader leaves", async () => {
  const client = {
    $call: vi.fn<BetterAppsClient["$call"]>().mockImplementation(
      async (_feature, _name, _input, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new Error("cancelled")))
        })
    )
  }
  const cache = queryClientFor(client)
  const stop = (id: string) => cache.cancelQueries({ queryKey: counts.key(record(id)) })
  const results = Promise.allSettled(["a", "b", "c"].map((id) => counts.run(client, record(id))))
  await stop("a")
  const request = client.$call.mock.calls[0]
  expect(request?.[2]).toEqual({ subjectType: "invoice", subjectIds: ["b", "c"] })
  await stop("b")
  expect(request?.[3]?.signal?.aborted).toBe(false)
  await stop("c")
  expect(request?.[3]?.signal?.aborted).toBe(true)
  expect((await results).map((result) => result.status)).toEqual(["rejected", "rejected", "rejected"])
})

it("paginates within one filter and purges all filters when authorization changes", async () => {
  const items = notes.list
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue({ values: ["one"], cursor: "next" }) }
  const options = items.options(client, { owner: "me" })
  const first = await items.run(client, { owner: "me" })
  expect(first.pageParams).toEqual([null])
  const pageParam = options.getNextPageParam(first.pages[0]!)
  client.$call.mockResolvedValueOnce({ values: ["two"], cursor: null })
  const next = await options.queryFn({ signal: new AbortController().signal, pageParam })
  expect(options.getNextPageParam(next)).toBeNull()
  expect(client.$call.mock.calls[1]?.[2]).toEqual({ owner: "me", cursor: "next" })
  await refresh(client, [["notes"]])
  client.$call.mockRejectedValueOnce(new BetterAppsClientError("FORBIDDEN", "denied", { status: 403 }))
  await expect(items.run(client, { owner: "team" })).rejects.toMatchObject({ status: 403 })
  expect(queryClientFor(client).getQueryData(items.key({ owner: "me" }))).toBeUndefined()
})

it("refreshes on successful writes, including an already removed record", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue("old") }
  const { get: note, update, remove } = notes
  const id = { id: "42" }
  await note.run(client, id)
  await update.run(client, id)
  client.$call.mockResolvedValueOnce("new")
  expect(await note.run(client, id)).toBe("new")
  client.$call.mockRejectedValueOnce(new BetterAppsClientError("NOT_FOUND", "missing", { status: 404 }))
  await remove.run(client, id)
  expect(queryClientFor(client).getQueryState(note.key(id))?.isInvalidated).toBe(true)
})

it("keeps preview inputs out of cached reads and clears only the requested feature", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValue("value") }
  const cache = queryClientFor(client)
  const { preview, get } = notes
  const input = { id: "preview" }
  expect(await preview.run(client, input)).toBe("value")
  expect(cache.getQueryCache().getAll()).toEqual([])
  expect(cache.getMutationCache().getAll()).toEqual([])
  await get.run(client, input)
  cache.setQueryData(["elsewhere"], "retained")
  forget(client, "notes")
  expect(cache.getQueryData(get.key(input))).toBeUndefined()
  expect(cache.getQueryData(["elsewhere"])).toBe("retained")
})

it("keeps a synchronous transport failure local to its page", async () => {
  const error = new Error("invalid subject")
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockImplementationOnce(() => {
        throw error
      })
      .mockResolvedValue({ values: { c: 3 } })
  }
  const reads = ["a", "b", "c"].map((id) => counts.run(client, record(id)))
  const results = await Promise.allSettled(reads)
  expect(results).toEqual([
    { status: "rejected", reason: error },
    { status: "rejected", reason: error },
    { status: "fulfilled", value: 3 }
  ])
})

it.each([401, 403, 404])("applies the default permission scope for HTTP %i", async (status) => {
  const client = {
    $call: vi
      .fn<BetterAppsClient["$call"]>()
      .mockResolvedValueOnce("other")
      .mockResolvedValueOnce({ values: ["one"], cursor: null })
  }
  const { get, list } = notes
  const cache = queryClientFor(client)
  await get.run(client, { id: "other" })
  await list.run(client, { owner: "ada" })
  client.$call.mockRejectedValueOnce(new BetterAppsClientError("HTTP_ERROR", "", { status }))
  await expect(get.run(client, { id: "gone" })).rejects.toMatchObject({ status })
  expect(cache.getQueryData(get.key({ id: "other" }))).toBe(status === 404 ? "other" : undefined)
  expect(cache.getQueryData(list.key({ owner: "ada" })) !== undefined).toBe(status !== 401)
})

it("binds a typed feature once and reconciles a mutation before invalidation", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>().mockResolvedValueOnce("old").mockResolvedValueOnce("new") }
  const repository = createRepository<Notes>({ feature: "notes" }).endpoints((build) => {
    const note = build.query("get")
    return {
      note,
      rename: build.mutation("update", {
        invalidates: (input) => [note.key(input)],
        commit: (owner, input, result) => {
          queryClientFor(owner).setQueryData(note.key(input), result)
        }
      }),
      preview: build.command("get")
    }
  })
  const { note, rename } = repository.endpoints
  const input = { id: "a" }
  await note.run(client, input)
  await rename.run(client, input)
  expect(queryClientFor(client).getQueryState(note.key(input))).toMatchObject({ data: "new", isInvalidated: true })
  expect(client.$call.mock.calls.map(([feature, action]) => [feature, action])).toEqual([
    ["notes", "get"],
    ["notes", "update"]
  ])
})

it("binds a workflow once to the repository and never sends a second request", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>() }
  const reads = createRepository<Notes>({ feature: "notes" }).endpoints((build) => ({
    counts: build.batchQuery("counts", {
      field: "values",
      limit: 2,
      refetchInterval: (value) => (value === 0 ? 1000 : false)
    })
  }))
  const { endpoints } = createRepository({
    reads,
    workflow: () => ({
      update: async ({ id }: { id: string }) => ({ saved: id }),
      remove: async ({ id }: { id: string }) => ({ removed: id })
    })
  }).endpoints((build) => ({
    save: build.mutation("update"),
    remove: build.mutation("remove")
  }))
  expect(await endpoints.save.run(client, { id: "a" })).toEqual({ saved: "a" })
  expect(await endpoints.remove.run(client, { id: "a" })).toEqual({ removed: "a" })
  expect(client.$call).not.toHaveBeenCalled()
  expect(endpoints.counts.refetchInterval?.(0)).toBe(1000)
  expect(endpoints.counts.refetchInterval?.(null)).toBe(false)
})

it("runs a custom write once without calling the default transport", async () => {
  const client = { $call: vi.fn<BetterAppsClient["$call"]>() }
  const write = vi.fn<(client: object, id: string) => Promise<{ removed: string }>>(async (_client, id) => ({
    removed: id
  }))
  const { endpoints } = createRepository<Notes>({ feature: "notes" }).endpoints((build) => ({
    remove: build.mutation("remove", { write, invalidates: [["notes", "list"]] })
  }))
  expect(await endpoints.remove.run(client, "one")).toEqual({ removed: "one" })
  expect(write).toHaveBeenCalledTimes(1)
  expect(client.$call).not.toHaveBeenCalled()
})
