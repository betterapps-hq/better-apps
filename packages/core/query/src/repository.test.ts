import { BetterAppsClientError, type QueryData } from "better-apps/client"
import { expect, expectTypeOf, it, vi } from "vite-plus/test"
import { createRepository, dispatch, queryClientFor } from "./index"

type Filter = { team: string; token: string }
type Reads = {
  list: { input: Filter; output: { ids: string[]; cursor: string | null } }
  get: { input: Filter; output: string }
}
type Writes = {
  rename: { input: { name: string }; output: string }
  rotate: { input: { token: string }; output: string }
}

function setup() {
  const client = {}
  const cache = queryClientFor(client)
  const read = vi.fn<(client: object, name: keyof Reads, input: QueryData, signal: AbortSignal) => Promise<unknown>>()
  const reads = createRepository<Reads, "list">({
    feature: "teams",
    key: ({ team }) => team,
    access: (_name, { team }, denial) => (denial.status === 401 ? "session" : String(team)),
    read
  }).endpoints((build) => ({ list: build.infiniteQuery("list", { rows: "ids" }), get: build.query("get") }))
  const repository = createRepository({
    reads,
    workflow: dispatch<Writes>(() => ({
      write: async (name, input) => {
        if (name === "rotate") {
          return "new token"
        }
        if ("name" in input) {
          return input.name
        }
        throw new Error("Missing team name")
      }
    }))
  }).endpoints((build) => ({
    rotate: build.command("rotate"),
    rename: build.mutation("rename")
  }))
  return { client, cache, read, ...repository.endpoints }
}

const filter = { team: "one", token: "private" }

it("sends credentials and cursors to the transport without adding them to the list key", async () => {
  const { client, cache, list, read } = setup()
  read.mockResolvedValueOnce({ ids: ["a"], cursor: "next" }).mockResolvedValueOnce({ ids: ["b"], cursor: null })
  await list.run(client, filter)
  await list.more(client, filter)
  await list.more(client, filter)
  expect(read.mock.calls.map((call) => call[2])).toEqual([filter, { ...filter, cursor: "next" }])
  expect(
    cache
      .getQueryCache()
      .getAll()
      .map(({ queryKey }) => queryKey)
  ).toEqual([["teams", "list", "one"]])
  expect(cache.getQueryData(list.key(filter))).toMatchObject({ pageParams: [null, "next"] })
})

it.each([401, 403])(
  "uses the transport's permission groups across list and detail reads on HTTP %i",
  async (status) => {
    const { client, cache, list, get, read } = setup()
    const other = { ...filter, team: "two" }
    read.mockResolvedValue("record")
    await get.run(client, filter)
    await get.run(client, other)
    read.mockRejectedValueOnce(new BetterAppsClientError("HTTP_ERROR", "", { status }))
    await expect(list.run(client, filter)).rejects.toMatchObject({ status })
    expect(cache.getQueryData(get.key(filter))).toBeUndefined()
    expect(cache.getQueryData(get.key(other))).toBe(status === 401 ? undefined : "record")
  }
)

it("retains the pending mutation but never records secret rotation in the same transport", async () => {
  const { client, cache, rotate, rename } = setup()
  expectTypeOf<Parameters<typeof rotate.run>[1]>().toEqualTypeOf<{ token: string }>()
  expectTypeOf<Awaited<ReturnType<typeof rename.run>>>().toEqualTypeOf<string>()
  const pending = rename.run(client, { name: "updated" })
  const secret = rotate.run(client, { token: "private" })
  expect(
    cache
      .getMutationCache()
      .getAll()
      .map(({ options }) => options.mutationKey)
  ).toEqual([["teams", "rename"]])
  expect(await Promise.all([pending, secret])).toEqual(["updated", "new token"])
  expect(cache.getMutationCache().findAll({ mutationKey: ["teams", "rotate"] })).toEqual([])
})

it("rejects a workflow that would silently replace an existing read", () => {
  const reads = createRepository<Reads, "list">({ feature: "teams", read: async () => "team" }).endpoints((build) => ({
    team: build.query("get")
  }))
  const definition = createRepository({ reads, workflow: () => ({ rename: async (name: string) => name }) })
  expect(() => definition.endpoints((build) => ({ team: build.mutation("rename") }))).toThrow(/teams.team/)
})
