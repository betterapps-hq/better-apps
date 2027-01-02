import { createRepository, command, pages, mutation, query } from "@better-apps/query"
import { act, render, renderHook, waitFor } from "@testing-library/react"
import { it, expect, vi } from "vite-plus/test"
import { BetterAppsProvider, createHooks } from "./index"

it("uses the same query for a loader, a mounted hook and an imperative write during the first fetch", async () => {
  let finish!: (value: string) => void
  const first = new Promise<string>((resolve) => {
    finish = resolve
  })
  const client = {}
  const read = vi
    .fn<(client: object, id: string) => Promise<string>>(async (_c: object, id: string) => id)
    .mockReturnValueOnce(first)
  const list = query("example", "list", { read })
  const detach = mutation("example", "detach", {
    write: async (_c, id: string) => id,
    invalidates: (id) => [list.key(id)]
  })
  const { useList, useDetach } = createHooks(createRepository({ feature: "example", endpoints: { list, detach } }))
  const view = renderHook(() => ({ files: useList("fresh"), remove: useDetach() }), {
    wrapper: ({ children }) => <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
  })
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
  await act(() => detach.run(client, "fresh"))
  finish("stale")
  await waitFor(() => expect(view.result.current.files.data).toBe("fresh"))
  expect(await list.run(client, "fresh")).toBe("fresh")
  expect(read).toHaveBeenCalledTimes(2)
  await act(() => view.result.current.remove.mutateAsync("fresh"))
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3))
  expect(view.result.current.remove.data).toBe("fresh")
  view.unmount()
})

it("discards mounted data and mutation state when the provider switches viewer", async () => {
  const first = {},
    second = {}
  const list = query("record", "list", { read: async (client) => (client === first ? "Alice" : "Bob") })
  const save = mutation("record", "save", { write: async () => "saved", invalidates: () => [] })
  const { useList, useSave } = createHooks(createRepository({ feature: "record", endpoints: { list, save } }))
  function View() {
    const { data } = useList()
    const change = useSave()
    return (
      <button onClick={() => change.mutate(undefined)}>
        {data} {change.data}
      </button>
    )
  }
  const tree = (client: object) => (
    <BetterAppsProvider client={client}>
      <View />
    </BetterAppsProvider>
  )
  const view = render(tree(first))
  await act(async () => {
    ;(await view.findByText("Alice")).click()
  })
  await view.findByText("Alice saved")
  view.rerender(tree(second))
  expect(view.queryByText("Alice saved")).toBeNull()
  await view.findByText("Bob")
  view.unmount()
})
it("uses a server cursor and delivers a private result directly", async () => {
  const list = pages("examples", "list", {
    read: async (_c, _i: void, _s, cursor) => cursor ?? "first",
    cursor: (row) => (row === "first" ? "second" : null)
  })
  const rotate = command("examples", "rotate", { write: async (_client, key: string) => key, invalidates: () => [] })
  const { useList, useRotate } = createHooks(createRepository({ feature: "examples", endpoints: { list, rotate } }))
  const client = {}
  const view = renderHook(() => ({ list: useList(), rotate: useRotate() }), {
    wrapper: ({ children }) => <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
  })
  await waitFor(() => expect(view.result.current.list.hasNextPage).toBe(true))
  await act(async () => {
    await view.result.current.list.fetchNextPage()
  })
  await waitFor(() => expect(view.result.current.list.data?.pages).toEqual(["first", "second"]))
  expect(await view.result.current.rotate("private")).toBe("private")
  view.unmount()
})

it("allows a disabled observer and keeps a late write error on the original record", async () => {
  const client = {}
  const read = vi.fn<() => Promise<string>>().mockResolvedValue("visible")
  const list = query("records", "list", { read })
  let fail!: (reason: Error) => void
  const failure = new Promise<string>((_, reject) => {
    fail = reject
  })
  const save = mutation("records", "save", {
    write: (_client, id: string) => (id === "a" ? failure : Promise.resolve(id)),
    invalidates: []
  })
  const { useList, useSave } = createHooks(createRepository({ feature: "records", endpoints: { list, save } }))
  const view = renderHook((id: string) => ({ list: useList(undefined, { enabled: id !== "a" }), save: useSave(id) }), {
    wrapper: ({ children }) => <BetterAppsProvider client={client}>{children}</BetterAppsProvider>,
    initialProps: "a"
  })
  expect(read).not.toHaveBeenCalled()
  const pending = view.result.current.save.mutateAsync("a").catch((error: unknown) => error)
  view.rerender("b")
  await waitFor(() => expect(view.result.current.list.data).toBe("visible"))
  await act(async () => {
    fail(new Error("rejected"))
    expect(await pending).toMatchObject({ message: "rejected" })
  })
  expect(view.result.current.save.error).toBeNull()
  expect(view.result.current.save.isPending).toBe(false)
  view.unmount()
})

it("preserves feature resets and refreshes when binding a repository to React", async () => {
  const client = {}
  const read = vi.fn<() => Promise<number>>().mockResolvedValueOnce(1).mockResolvedValue(2)
  const items = query("records", "items", { read })
  const repository = createHooks(createRepository({ feature: "records", endpoints: { items } }))
  expect(await repository.endpoints.items.run(client)).toBe(1)
  await repository.refresh(client)
  expect(await items.run(client)).toBe(2)
  repository.reset(client)
  await items.run(client)
  expect(read).toHaveBeenCalledTimes(3)
})

it("keeps a mounted mutation usable after reset and discards the previous result", async () => {
  const client = {}
  const save = mutation("files", "save", {
    write: async (_client, id: string) => id,
    invalidates: []
  })
  const repo = createHooks(createRepository({ feature: "files", endpoints: { save } }))
  const view = renderHook(() => repo.useSave(), {
    wrapper: ({ children }) => <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
  })
  act(() => repo.reset(client))
  await act(async () => {
    await view.result.current.mutateAsync("old")
  })
  await waitFor(() => expect(view.result.current.data).toBe("old"))
  act(() => repo.reset(client))
  expect(view.result.current.data).toBeUndefined()
  await act(async () => {
    await view.result.current.mutateAsync("new")
  })
  await waitFor(() => expect(view.result.current.data).toBe("new"))
  view.unmount()
})
