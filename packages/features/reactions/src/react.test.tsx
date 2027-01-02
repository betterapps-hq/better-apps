// @vitest-environment happy-dom
import { BetterAppsProvider } from "@better-apps/react"
import { act, configure, renderHook, waitFor } from "@testing-library/react"
import { BetterAppsClientError } from "better-apps/client"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vite-plus/test"
import { acmePage } from "../test/app"
import { browser } from "../test/browser"
import { reactionsRepository } from "./react"

// `waitFor` gives up after a second by default, and a busy computer can take longer. The limit only ends a wait that
// would never finish, short of the test's own timeout so the failure says what it waited for.
configure({ asyncUtilTimeout: 20_000 })

const inv1 = { subjectType: "invoice", subjectId: "inv-1" } as const

function rendered(userId: "ada" | "bob" | "gus" | null = "bob", options?: Parameters<typeof browser>[1]) {
  const view = browser(userId, options)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BetterAppsProvider client={view.client}>{children}</BetterAppsProvider>
  )
  return { ...view, wrapper }
}

describe("reactions hooks", () => {
  it("load records that mount together in one call, and toggle at once", async () => {
    const { api, as, requests, wrapper } = rendered()
    await api.react({ ...inv1, emoji: "👍" }, as("ada"))
    const { result } = renderHook(
      () => ({
        first: reactionsRepository.views.useSubjectReactions(inv1),
        second: reactionsRepository.views.useSubjectReactions({ subjectType: "invoice", subjectId: "inv-2" })
      }),
      { wrapper }
    )
    expect(result.current.first.state).toBe("loading")
    await waitFor(() => expect(result.current.first.state).toBe("ready"))
    expect(requests.filter((name) => name !== "getSettings")).toEqual(["listReactions"])
    expect(result.current.first.reactions).toEqual([{ emoji: "👍", count: 1, reacted: false }])
    let toggling: Promise<void> = Promise.resolve()
    act(() => {
      toggling = result.current.first.toggle("👍")
    })
    expect(result.current.first.reactions).toEqual([{ emoji: "👍", count: 2, reacted: true }])
    expect(result.current.first.isPending("👍")).toBe(true)
    await act(async () => {
      await toggling
    })
    expect(result.current.first.isPending("👍")).toBe(false)
    expect(result.current.first.writeError).toBeNull()
  })

  it("keeps the single-reaction limit for mounted records after a reset", async () => {
    const { api, as, wrapper, reactions, hold, requests } = rendered("bob", { maxPerUser: 1 })
    await api.react({ ...inv1, emoji: "👍" }, as("bob"))
    const { result } = renderHook(() => reactionsRepository.views.useSubjectReactions(inv1), { wrapper })
    const ready = () =>
      waitFor(() => {
        expect(result.current.reactions[0]?.reacted).toBe(true)
        expect(Object.values(reactions.store.getSnapshot().settings)[0]?.maxPerUser).toBe(1)
      })
    await ready()
    act(() => reactions.reset())
    await ready()
    const release = hold("react")
    let saving!: Promise<void>
    act(() => {
      saving = result.current.toggle("🎉")
    })
    const optimistic = result.current.reactions.map((row) => row.emoji)
    await act(async () => {
      release()
      await saving
    })
    expect(optimistic).toEqual(["🎉"])
    expect(requests.filter((name) => name === "getSettings")).toHaveLength(2)
  })

  it("report a refused toggle until the next one, and not one a reset cancelled", async () => {
    const { reactions, wrapper } = rendered()
    const locked = { subjectType: "invoice", subjectId: "inv-locked" } as const
    const { result } = renderHook(() => reactionsRepository.views.useSubjectReactions(locked), { wrapper })
    await waitFor(() => expect(result.current.state).toBe("ready"))
    await act(async () => {
      await result.current.toggle("👍")
    })
    expect(result.current.writeError).toMatchObject({ code: "FORBIDDEN" })
    expect(result.current.reactions).toEqual([])
    await act(async () => {
      const toggling = result.current.toggle("👍")
      reactions.reset()
      await toggling
    })
    expect(result.current.writeError).toBeNull()
  })

  it("ignore a late refusal on a locked invoice after a successful toggle on another invoice", async () => {
    const { api, as, wrapper, holdAnswer, answered } = rendered()
    await api.react({ ...inv1, emoji: "👍" }, as("bob"))
    const { result, rerender } = renderHook(
      (subjectId) => reactionsRepository.views.useSubjectReactions({ subjectType: "invoice", subjectId }),
      {
        wrapper,
        initialProps: "inv-locked"
      }
    )
    await waitFor(() => expect(result.current.state).toBe("ready"))
    const release = holdAnswer("react")
    let toggling!: Promise<void>
    act(() => {
      toggling = result.current.toggle("👍")
    })
    await waitFor(() => expect(answered).toContain("react"))
    rerender("inv-1")
    await waitFor(() => expect(result.current.reactions[0]?.reacted).toBe(true))
    await act(async () => {
      await result.current.toggle("👍")
    })
    expect(result.current.reactions).toEqual([])
    await act(async () => {
      release()
      await toggling
    })
    expect(result.current.writeError).toBeNull()
  })

  it.each(["invoice change", "reset"])("clear a visible toggle error on %s", async (change) => {
    const { wrapper, reactions } = rendered()
    const { result, rerender } = renderHook(
      (subjectId) => reactionsRepository.views.useSubjectReactions({ subjectType: "invoice", subjectId }),
      {
        wrapper,
        initialProps: "inv-locked"
      }
    )
    await waitFor(() => expect(result.current.state).toBe("ready"))
    await act(async () => {
      await result.current.toggle("👍")
    })
    expect(result.current.writeError).toMatchObject({ code: "FORBIDDEN" })
    if (change === "reset") {
      act(() => reactions.reset())
    } else {
      rerender("inv-1")
    }
    expect(result.current.writeError).toBeNull()
  })

  it("show public counts when a signed-out visitor opens a list that requires sign-in", async () => {
    const { api, as, wrapper, requests } = rendered(null)
    await api.react({ ...acmePage, emoji: "👍" }, as("ada"))
    const counts = renderHook(() => reactionsRepository.views.useSubjectReactions(acmePage), { wrapper })
    await waitFor(() => expect(counts.result.current.reactions).toHaveLength(1))
    const people = renderHook(() => reactionsRepository.views.useReactors(acmePage, "👍"), { wrapper })
    await waitFor(() => expect(people.result.current.error).toMatchObject({ status: 401 }))
    expect(people.result.current.userIds).toEqual([])
    expect(counts.result.current.state).not.toBe("error")
    await waitFor(() => expect(counts.result.current.reactions).toEqual([{ emoji: "👍", count: 1, reacted: false }]))
    expect(requests.filter((name) => name === "listReactors")).toHaveLength(1)
  })

  it("stop loading both open reactor lists after a 401", async () => {
    const { client } = browser()
    const error = new BetterAppsClientError("UNAUTHENTICATED", "", { status: 401 })
    const call = vi.fn<typeof client.$call>(client.$call).mockRejectedValueOnce(error).mockRejectedValueOnce(error)
    const expired = { ...client, $call: call }
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BetterAppsProvider client={expired}>{children}</BetterAppsProvider>
    )
    const { result } = renderHook(
      () => [reactionsRepository.views.useReactors(inv1, "👍"), reactionsRepository.views.useReactors(inv1, "🎉")],
      { wrapper }
    )
    await waitFor(() => expect(result.current[0]?.state).toBe("error"))
    expect(result.current[1]?.error).toBe(error)
    expect(call).toHaveBeenCalledTimes(2)
  })

  it("load who reacted with an emoji", async () => {
    const { api, as, wrapper } = rendered()
    await api.react({ ...inv1, emoji: "🎉" }, as("ada"))
    const { result } = renderHook(() => reactionsRepository.views.useReactors(inv1, "🎉"), { wrapper })
    expect(result.current.state).toBe("loading")
    await waitFor(() => expect(result.current.state).toBe("ready"))
    expect(result.current.userIds).toEqual(["ada"])
    expect(result.current.users.ada?.name).toBe("Ada Lovelace")
    expect(result.current.hasMore).toBe(false)
    await act(async () => {
      await result.current.loadMore()
    })
    expect(result.current.error).toBeNull()
  })

  it("keep showing who reacted while the list loads again after a change", async () => {
    const { api, as, holdAnswer, reactions, requests, wrapper } = rendered()
    await api.react({ ...inv1, emoji: "🎉" }, as("ada"))
    const { result } = renderHook(() => reactionsRepository.views.useReactors(inv1, "🎉"), { wrapper })
    await waitFor(() => expect(result.current.state).toBe("ready"))
    const release = holdAnswer("listReactors")
    await act(async () => {
      await reactions.react({ ...inv1, emoji: "🎉" })
    })
    // The list is stale and loading again, and still shows Ada meanwhile.
    expect(result.current.userIds).toEqual(["ada"])
    expect(result.current.stale).toBe(true)
    expect(requests.filter((name) => name === "listReactors")).toHaveLength(2)
    release()
    await waitFor(() => expect(result.current.stale).toBe(false))
    expect(result.current.userIds).toEqual(["ada", "bob"])
  })
})

describe("useReactionSettings", () => {
  it("loads how reactions work on a record, or the error", async () => {
    const { wrapper } = rendered()
    const { result } = renderHook(() => reactionsRepository.useReactionSettings(inv1), { wrapper })
    expect(result.current.data).toBeUndefined()
    await waitFor(() => expect(result.current.data).toMatchObject({ maxPerUser: 20, emojis: null }))
    const hidden = renderHook(
      () => reactionsRepository.useReactionSettings({ subjectType: "invoice", subjectId: "inv-globex" }),
      {
        wrapper
      }
    )
    await waitFor(() => expect(hidden.result.current.error).toMatchObject({ code: "NOT_FOUND" }))
  })
})

it("clears a previous settings refusal when the record changes", async () => {
  const { wrapper } = rendered()
  const view = renderHook(
    (id: string) => reactionsRepository.useReactionSettings({ subjectType: "invoice", subjectId: id }),
    {
      wrapper,
      initialProps: "inv-globex"
    }
  )
  await waitFor(() => expect(view.result.current.error).toBeTruthy())
  view.rerender("inv-1")
  expect(view.result.current.error).toBeNull()
  await waitFor(() => expect(view.result.current.data).toBeTruthy())
})
