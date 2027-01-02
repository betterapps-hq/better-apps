import { bindReads, query, createRepository } from "@better-apps/query"
import { act, render, renderHook, screen } from "@testing-library/react"
import { BetterAppsClientError, createBetterAppsClient, createStore } from "better-apps/client"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vite-plus/test"
import {
  BetterAppsProvider,
  useBetterApps,
  usePending,
  useQueryPage,
  useQueryRead,
  useStore,
  useWriteError
} from "./index"

describe("shared queries", () => {
  it("keeps one subscription across equivalent inputs and stops on null", async () => {
    const read = vi.fn<() => Promise<{ rows: number[] }>>(async () => ({ rows: [1] }))
    const client = bindReads({}, { feature: "test", endpoints: { list: query("test", "list", { read }) } })
    const show = vi.spyOn(client, "show")
    const view = renderHook((input: object | null) => useQueryRead(client, "list", input), {
      initialProps: { a: 1, b: 2 } as object | null
    })
    await act(async () => view.result.current.refresh())
    expect(view.result.current.read?.data).toEqual({ rows: [1] })
    view.rerender({ b: 2, a: 1 })
    expect(show).toHaveBeenCalledTimes(1)
    view.rerender(null)
    const before = read.mock.calls.length
    await act(async () => {
      client.refresh()
      await view.result.current.refresh()
    })
    expect(view.result.current.read).toBeUndefined()
    expect(read).toHaveBeenCalledTimes(before)
  })

  it("loads the next page for the active key only", async () => {
    type Reads = { list: { input: { limit: number }; output: { rows: { id: string }[]; cursor: string | null } } }
    const source = createRepository<Reads, "list">({
      feature: "test",
      read: async (_client, _name, input) =>
        input.cursor ? { rows: [{ id: "2" }], cursor: null } : { rows: [{ id: "1" }], cursor: "next" }
    }).endpoints((build) => ({ list: build.infiniteQuery("list", { rows: "rows" }) }))
    const client = bindReads({}, source)
    const view = renderHook(
      (enabled) => {
        const { key, read } = useQueryRead(client, "list", enabled ? { limit: 1 } : null)
        const data = read?.data as { rows: object[]; cursor: string | null } | undefined
        return { data, ...useQueryPage(client, key, data?.cursor) }
      },
      { initialProps: true }
    )
    await act(async () => client.load("list", { limit: 1 }))
    expect(view.result.current.hasMore).toBe(true)
    await act(async () => view.result.current.loadMore())
    expect(view.result.current.data?.rows).toEqual([{ id: "1" }, { id: "2" }])
    expect(view.result.current.hasMore).toBe(false)
    view.rerender(false)
    const more = vi.spyOn(client, "loadMore")
    await view.result.current.loadMore()
    expect(more).not.toHaveBeenCalled()
  })

  it("treats an id containing a newline as one pending record", () => {
    const store = createStore<{ pending: string[]; person: number }>({ pending: [], person: 0 })
    store.setState((state) => ({ ...state, pending: ["one\ntwo", "other"] }))
    const { result } = renderHook(() => usePending(store, ["one\ntwo"]))
    expect(result.current()).toBe(true)
    expect(result.current("one")).toBe(false)
    expect(result.current("other")).toBe(true)
    act(() => store.setState((state) => ({ ...state, pending: ["other"] })))
    expect(result.current()).toBe(false)
  })
})

describe("useWriteError", () => {
  function pendingWrite() {
    let reject: (error: Error) => void
    const promise = new Promise<never>((_, fail) => {
      reject = fail
    })
    return { promise, reject: (error: Error) => reject(error) }
  }

  it("keeps the newer error even if the first write fails last", async () => {
    const { result } = renderHook(() => useWriteError("booking"))
    const first = pendingWrite()
    const latest = new Error("Already booked")
    await act(async () => {
      const earlier = result.current.run(() => first.promise)
      expect(await result.current.run(() => Promise.reject(latest))).toBeNull()
      first.reject(new Error("Timed out"))
      expect(await earlier).toBeNull()
    })
    expect(result.current.writeError).toBe(latest)
  })

  it("treats a local refusal as a new attempt and clears it on retry", async () => {
    const { result } = renderHook(() => useWriteError("booking"))
    const first = pendingWrite()
    await act(async () => {
      const earlier = result.current.run(() => first.promise)
      result.current.refuse("Missing time")
      first.reject(new Error("Timed out"))
      await earlier
    })
    expect(result.current.writeError?.message).toBe("Missing time")
    await act(async () => {
      expect(await result.current.run(() => Promise.resolve("saved"))).toBe("saved")
    })
    expect(result.current.writeError).toBeNull()
  })

  it("forgets unfinished writes on reset and when leaving a record", async () => {
    const { result, rerender } = renderHook((id) => useWriteError(id), { initialProps: "first" })
    for (const change of [() => act(result.current.clear), () => rerender("second")]) {
      const first = pendingWrite()
      let earlier: Promise<null>
      act(() => {
        earlier = result.current.run(() => first.promise)
      })
      change()
      rerender("first")
      await act(async () => {
        first.reject(new Error("Timed out"))
        await earlier
      })
      expect(result.current.writeError).toBeNull()
    }
  })

  it("does not report a cancelled request as a failure", async () => {
    const { result } = renderHook(() => useWriteError("booking"))
    await act(async () => {
      const aborted = new BetterAppsClientError("ABORTED", "Cancelled", { status: 0 })
      expect(await result.current.run(() => Promise.reject(aborted))).toBeNull()
    })
    expect(result.current.writeError).toBeNull()
  })
})

describe("useBetterApps", () => {
  it("returns the provider's client", () => {
    const client = createBetterAppsClient({ fetch: () => Promise.resolve(Response.json("pong")) })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
    )
    const { result } = renderHook(() => useBetterApps(), { wrapper })
    expect(result.current).toBe(client)
  })

  it("explains a missing provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(() => renderHook(() => useBetterApps())).toThrow("useBetterApps needs a BetterAppsProvider above it.")
    vi.restoreAllMocks()
  })
})

describe("useStore", () => {
  it("re-renders when the store changes", () => {
    const store = createStore({ count: 0, label: "a" })
    function Count() {
      return <output>{useStore(store).count}</output>
    }
    render(<Count />)
    expect(screen.getByRole("status").textContent).toBe("0")
    act(() => store.setState((state) => ({ ...state, count: 1 })))
    expect(screen.getByRole("status").textContent).toBe("1")
  })

  it("re-renders a selection only when it changes, and caches new objects per state", () => {
    const store = createStore({ count: 0, label: "a" })
    const renders = vi.fn<() => void>()
    const { result } = renderHook(() => {
      renders()
      return useStore(
        store,
        (state) => ({ label: state.label }),
        (a, b) => a.label === b.label
      )
    })
    const first = result.current
    act(() => store.setState((state) => ({ ...state, count: 1 })))
    expect(result.current).toBe(first)
    act(() => store.setState((state) => ({ ...state, label: "b" })))
    expect(result.current).toEqual({ label: "b" })
    // The first render, then the label change; the count change selected an equal value.
    expect(renders).toHaveBeenCalledTimes(2)
  })

  it("follows a selector that changes between renders", () => {
    const store = createStore({ a: 1, b: 2 })
    const { result, rerender } = renderHook(({ key }: { key: "a" | "b" }) => useStore(store, (state) => state[key]), {
      initialProps: { key: "a" as "a" | "b" }
    })
    expect(result.current).toBe(1)
    rerender({ key: "b" })
    expect(result.current).toBe(2)
  })
})
