// @vitest-environment happy-dom
import { BetterAppsProvider } from "@better-apps/react"
import { act, configure, renderHook, waitFor } from "@testing-library/react"
import { createBetterAppsClient } from "better-apps/client"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vite-plus/test"
import { setup, whenShared } from "../test/app"
import { browser } from "../test/browser"
import { commentsHttp } from "./http"
import type { CommentsOptions } from "./index"
import { createCommentsRepository } from "./query"
import { commentsRepository, createCommentsClient, useComments } from "./react"

const { useCreateThread, useReply, useResolveThread, useUpdateAnchor, useRemoveAnchor, useDeleteThread } =
  commentsRepository

// `waitFor` gives up after a second by default, and a busy computer can take longer. The limit only ends a wait that
// would never finish, short of the test's own timeout so the failure says what it waited for.
configure({ asyncUtilTimeout: 20_000 })

const onInvoice = { subjectType: "invoice", subjectId: "inv-1" } as const

it("keeps filtered thread lists separate from the full list when a pin is removed", async () => {
  const { api, as, wrapper } = rendered()
  await api.createThread({ ...onInvoice, comment: { text: "Plain" } }, as("bob"))
  const { thread } = await api.createThread(
    { ...onInvoice, comment: { text: "Pinned" }, anchor: { kind: "element", value: { selector: "#total" } } },
    as("bob")
  )
  const { result } = renderHook(
    () => ({
      all: commentsRepository.useListThreads(onInvoice).data?.pages[0]?.threads.length,
      pinned: commentsRepository.useListThreads({ ...onInvoice, hasAnchor: true }).data?.pages[0]?.threads.length,
      plain: commentsRepository.useListThreads({ ...onInvoice, hasAnchor: false }).data?.pages[0]?.threads.length,
      unpin: useRemoveAnchor().mutateAsync
    }),
    { wrapper }
  )
  await waitFor(() => expect(result.current).toMatchObject({ all: 2, pinned: 1, plain: 1 }))
  await act(() => result.current.unpin({ threadId: thread.id }))
  await waitFor(() => expect(result.current).toMatchObject({ all: 2, pinned: 0, plain: 2 }))
})

function rendered(userId: "ada" | "bob" | "gus" = "bob", extra: Partial<CommentsOptions> = {}) {
  const view = browser(userId, extra)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BetterAppsProvider client={view.client}>{children}</BetterAppsProvider>
  )
  return { ...view, wrapper }
}

function pendingWrite() {
  const server = setup()
  const { app, identity } = server
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const sent = vi.fn<() => void>()
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    http: { comments: commentsHttp },
    headers: identity.headers("bob"),
    fetch: async (url, init) => {
      if (init.method !== "GET") {
        sent()
        await gate
      }
      return app.handler(new Request(url, init))
    }
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
  )

  return { ...server, client, wrapper, sent, release }
}

describe("comments hooks", () => {
  it("shows an imperative repository write in the mounted thread list before confirmation", async () => {
    const { wrapper, client, sent, release } = pendingWrite()
    const { result } = renderHook(() => commentsRepository.views.useThreads(onInvoice), { wrapper })
    await waitFor(() => expect(result.current.state).toBe("ready"))
    const { createThread } = createCommentsRepository().endpoints
    let writing!: Promise<unknown>
    act(() => {
      writing = createThread.run(client, { ...onInvoice, comment: { text: "New" } })
    })
    await waitFor(() => expect(sent).toHaveBeenCalled())
    const optimistic = result.current.threads.length
    await act(async () => {
      release()
      await writing
    })
    expect(optimistic).toBe(1)
    expect(result.current.threads).toHaveLength(1)
  })

  it("load a subject's threads, and show a new one at once", async () => {
    const { api, as, wrapper, release } = pendingWrite()
    await api.createThread({ ...onInvoice, comment: { text: "Existing" } }, as("ada"))
    const { result } = renderHook(
      () => ({ list: commentsRepository.views.useThreads(onInvoice), create: useCreateThread() }),
      { wrapper }
    )
    expect(result.current.list.state).toBe("loading")
    await waitFor(() => expect(result.current.list.state).toBe("ready"))
    expect(result.current.list.threads).toHaveLength(1)
    expect(result.current.list.users.ada?.name).toBe("Ada Lovelace")
    expect(result.current.list.hasMore).toBe(false)
    let writing: Promise<unknown> = Promise.resolve()
    act(() => {
      writing = result.current.create.mutateAsync({ ...onInvoice, comment: { text: "New" } })
    })
    await waitFor(() => expect(result.current.create.status).toBe("pending"))
    expect(result.current.list.threads).toHaveLength(2)
    release()
    await act(async () => {
      await writing
    })
    await waitFor(() => expect(result.current.create.status).toBe("success"))
    await act(async () => {
      await result.current.list.refresh()
      await result.current.list.loadMore()
    })
    expect(result.current.list.threads).toHaveLength(2)
  })

  it("report a refused write on the mutation, then reset", async () => {
    const { wrapper } = rendered()
    const { result } = renderHook(() => useCreateThread(), { wrapper })
    await act(async () => {
      await result.current
        .mutateAsync({ subjectType: "invoice", subjectId: "inv-locked", comment: { text: "Hi" } })
        .catch(() => undefined)
    })
    await waitFor(() => expect(result.current.status).toBe("error"))
    expect(result.current.error).toMatchObject({ code: "FORBIDDEN" })
    act(() => result.current.reset())
    await waitFor(() => expect(result.current).toMatchObject({ status: "idle", error: null }))
  })

  it("show a write a reset cancelled as never having run", async () => {
    const { wrapper, release } = pendingWrite()
    const { result } = renderHook(() => ({ create: useCreateThread(), comments: useComments() }), { wrapper })
    let writing: Promise<unknown> = Promise.resolve()
    act(() => {
      writing = result.current.create
        .mutateAsync({ ...onInvoice, comment: { text: "Hi" } })
        .catch((error: unknown) => error)
    })
    await waitFor(() => expect(result.current.create.status).toBe("pending"))
    await act(async () => {
      result.current.comments.reset()
      release()
      expect(await writing).toMatchObject({ code: "ABORTED" })
    })
    await waitFor(() => expect(result.current.create).toMatchObject({ status: "idle", error: null }))
  })

  it("describe only the latest run, ignoring one that settles after a reset", async () => {
    const { wrapper } = rendered()
    const { result } = renderHook(() => useCreateThread(), { wrapper })
    let writing: Promise<unknown> = Promise.resolve()
    act(() => {
      writing = result.current.mutateAsync({ ...onInvoice, comment: { text: "Hi" } })
    })
    act(() => result.current.reset())
    await act(async () => {
      await writing
    })
    await waitFor(() => expect(result.current).toMatchObject({ status: "idle", error: null }))
  })

  it("keep the newer run's state when an older one settles after it", async () => {
    const { app, identity } = setup()
    const held: (() => void)[] = []
    const client = createBetterAppsClient<typeof app>({
      baseURL: "https://app.test",
      http: { comments: commentsHttp },
      headers: identity.headers("bob"),
      fetch: async (url, init) => {
        await new Promise<void>((resolve) => held.push(resolve))
        return app.handler(new Request(url, init))
      }
    })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BetterAppsProvider client={client}>{children}</BetterAppsProvider>
    )
    const { result } = renderHook(() => useCreateThread(), { wrapper })
    let older: Promise<unknown> = Promise.resolve()
    let newer: Promise<unknown> = Promise.resolve()
    act(() => {
      older = result.current
        .mutateAsync({ subjectType: "invoice", subjectId: "inv-locked", comment: { text: "Refused" } })
        .catch((error: unknown) => error)
    })
    act(() => {
      newer = result.current.mutateAsync({ ...onInvoice, comment: { text: "Saved" } })
    })
    await waitFor(() => expect(held).toHaveLength(2))
    await act(async () => {
      held[1]?.()
      await newer
    })
    await waitFor(() => expect(result.current).toMatchObject({ status: "success", error: null }))
    await act(async () => {
      held[0]?.()
      expect(await older).toMatchObject({ code: "FORBIDDEN" })
    })
    await waitFor(() => expect(result.current).toMatchObject({ status: "success", error: null }))
  })

  it("keeps an open thread during a network failure and catches up on the next refresh", async () => {
    const { client, api, as } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const viewer = { ...client, $call: call }
    const comments = createCommentsClient(viewer)
    const { result } = renderHook(() => commentsRepository.views.useThread(thread.id), {
      wrapper: ({ children }) => <BetterAppsProvider client={viewer}>{children}</BetterAppsProvider>
    })
    const messages = () => result.current.comments.map((comment) => comment.text)
    await waitFor(() => expect(messages()).toEqual(["First"]))
    await api.reply({ threadId: thread.id, text: "New while offline" }, as("ada"))
    call.mockRejectedValueOnce(new TypeError("Failed to fetch"))
    await act(async () => {
      await expect(comments.loadThread(thread.id)).rejects.toThrow("Failed to fetch")
    })
    expect(messages()).toEqual(["First"])
    await act(() => comments.loadThread(thread.id))
    expect(messages()).toEqual(["First", "New while offline"])
    expect(result.current.error).toBeNull()
  })

  it("load a thread with its comments, and reply", async () => {
    const { api, as, wrapper, release } = pendingWrite()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("ada"))
    const { result } = renderHook(
      () => ({
        view: commentsRepository.views.useThread(thread.id),
        reply: useReply(),
        resolve: useResolveThread(),
        none: commentsRepository.views.useThread(null)
      }),
      { wrapper }
    )
    expect(result.current.none.state).toBe("idle")
    await waitFor(() => expect(result.current.view.state).toBe("ready"))
    expect(result.current.view.thread?.id).toBe(thread.id)
    expect(result.current.view.comments.map((comment) => comment.text)).toEqual(["First"])
    let writing: Promise<{ comment: { id: string } }> | undefined
    act(() => {
      writing = result.current.reply.mutateAsync({ threadId: thread.id, text: "Second" })
    })
    await waitFor(() => expect(result.current.reply.isPending).toBe(true))
    const pendingId = result.current.view.comments.at(-1)?.id ?? ""
    expect(result.current.view.isPending(pendingId)).toBe(true)
    release()
    await act(async () => {
      await writing
      await result.current.resolve.mutateAsync({ threadId: thread.id })
      await result.current.view.loadMore()
      await result.current.none.loadMore()
    })
    expect(result.current.view.isPending(pendingId)).toBe(false)
    expect(result.current.view.thread?.status).toBe("resolved")
    expect(result.current.view.hasMore).toBe(false)
  })

  it("move a thread, and take it off its spot", async () => {
    const { api, as, wrapper } = rendered()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Here" } }, as("bob"))
    const { result } = renderHook(
      () => ({
        view: commentsRepository.views.useThread(thread.id),
        move: useUpdateAnchor(),
        unpin: useRemoveAnchor()
      }),
      { wrapper }
    )
    await waitFor(() => expect(result.current.view.state).toBe("ready"))
    await act(async () => {
      await result.current.move.mutateAsync({
        threadId: thread.id,
        anchor: { kind: "element", value: { selector: "#total" } }
      })
    })
    expect(result.current.view.thread).toMatchObject({
      anchor: { kind: "element", value: { selector: "#total" }, version: null }
    })
    await act(async () => {
      await result.current.unpin.mutateAsync({ threadId: thread.id })
    })
    expect(result.current.view.thread).toMatchObject({ anchor: null })
    await waitFor(() => expect(result.current.unpin.status).toBe("success"))
  })

  it("count threads for many subjects and keep the counts current", async () => {
    const { api, as, wrapper } = rendered()
    await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("bob"))
    const { result } = renderHook(
      () => ({
        counts: commentsRepository.views.useThreadCounts("invoice", ["inv-1", "inv-2"]),
        create: useCreateThread(),
        remove: useDeleteThread()
      }),
      { wrapper }
    )
    await waitFor(() =>
      expect(result.current.counts).toEqual({ "inv-1": { open: 1, total: 1 }, "inv-2": { open: 0, total: 0 } })
    )
    await act(async () => {
      await result.current.create.mutateAsync({ subjectType: "invoice", subjectId: "inv-2", comment: { text: "More" } })
    })
    expect(result.current.counts["inv-2"]).toEqual({ open: 1, total: 1 })
  })

  it("say who's reading and whose each comment is, and ask again once someone else is there", async () => {
    const { api, as, become, wrapper } = rendered("bob", whenShared)
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("bob"))
    await api.reply({ threadId: thread.id, text: "Second" }, as("ada"))
    const viewers: (string | null)[] = []
    const { result } = renderHook(
      () => {
        const list = commentsRepository.views.useThreads(onInvoice)
        const author = list.viewer?.author ?? null
        viewers.push(author && (author.type === "user" ? author.userId : author.name))
        return { list, view: commentsRepository.views.useThread(thread.id), reply: useReply() }
      },
      { wrapper }
    )
    expect(result.current.list.viewer).toBeNull()
    expect(result.current.view.viewer).toBeNull()
    await waitFor(() => expect(result.current.view.state).toBe("ready"))
    await waitFor(() => expect(result.current.list.state).toBe("ready"))
    const bob = { author: { type: "user", userId: "bob" }, canComment: true, canModerate: false }
    expect(result.current.list.viewer).toEqual(bob)
    expect(result.current.view.viewer).toEqual(bob)
    expect(result.current.view.comments.map((comment) => comment.mine)).toEqual([true, false])

    // Bob signed out in another tab, where a link had let a client in.
    become({ shares: [{ subjectId: "inv-1", metadata: { canComment: true }, person: { id: "sam", name: "Sam" } }] })
    viewers.length = 0
    void result.current.list.refresh()
    await waitFor(() => expect(result.current.view.viewer?.author).toMatchObject({ type: "external", name: "Sam" }))
    await waitFor(() => expect(result.current.list.viewer?.author).toMatchObject({ type: "external", name: "Sam" }))
    // The page had nobody in between, so what Bob was typing went with his composer.
    expect(viewers.filter((viewer, index) => viewer !== viewers[index - 1])).toEqual(["bob", null, "Sam"])
    expect(result.current.view.comments.map((comment) => comment.mine)).toEqual([false, false])
    await act(async () => {
      await result.current.reply.mutateAsync({ threadId: thread.id, text: "Third" })
    })
    expect(result.current.view.comments[2]).toMatchObject({ mine: true, authorName: "Sam" })
  })

  it("load counts again when a reset overtakes them", async () => {
    const { api, as, wrapper, requests } = rendered()
    await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("bob"))
    const { result } = renderHook(
      () => ({ counts: commentsRepository.views.useThreadCounts("invoice", ["inv-1"]), comments: useComments() }),
      {
        wrapper
      }
    )
    // The first request is still out when the reset comes, so its answer is ignored and a second one is made.
    await waitFor(() => expect(requests).toEqual(["GET /thread-counts"]))
    act(() => result.current.comments.reset())
    await waitFor(() => expect(result.current.counts).toEqual({ "inv-1": { open: 1, total: 1 } }))
    expect(requests).toEqual(["GET /thread-counts", "GET /thread-counts"])
  })

  it("load failed counts again when the list mounts", async () => {
    const { client } = browser("bob")
    const viewer = {
      ...client,
      $call: vi.fn<typeof client.$call>(client.$call).mockRejectedValueOnce(new Error("offline"))
    }
    const comments = createCommentsClient(viewer)
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BetterAppsProvider client={viewer}>{children}</BetterAppsProvider>
    )
    await expect(comments.loadCounts("invoice", ["inv-1"])).rejects.toThrow("offline")
    const { result } = renderHook(() => commentsRepository.views.useThreadCounts("invoice", ["inv-1"]), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ "inv-1": { open: 0, total: 0 } }))
  })

  it("clear mention suggestions when the store is reset", async () => {
    const { wrapper } = rendered()
    const { result } = renderHook(
      () => ({ mentions: commentsRepository.views.useSuggestMentions(onInvoice), comments: useComments() }),
      {
        wrapper
      }
    )
    await act(async () => {
      await result.current.mentions.search("ada")
    })
    expect(result.current.mentions.suggestions).toHaveLength(1)
    act(() => result.current.comments.reset())
    expect(result.current.mentions.suggestions).toEqual([])
  })

  it("suggest mentions as the viewer types", async () => {
    const { wrapper } = rendered()
    const { result } = renderHook(() => commentsRepository.views.useSuggestMentions(onInvoice), { wrapper })
    await act(async () => {
      await result.current.search("ada")
    })
    expect(result.current.suggestions.map((user) => user.id)).toEqual(["ada"])
    const refused = renderHook(
      () => commentsRepository.views.useSuggestMentions({ subjectType: "invoice", subjectId: "inv-locked" }),
      {
        wrapper
      }
    )
    await act(async () => {
      expect(await refused.result.current.search("a")).toEqual([])
    })
    expect(refused.result.current.error).toMatchObject({ code: "FORBIDDEN" })
  })
})

it("keeps mounted lists, replies and counts current after writes through the headless repository", async () => {
  const { client, api, as, wrapper } = rendered()
  const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("bob"))
  const { result } = renderHook(
    () => ({
      list: commentsRepository.views.useThreads(onInvoice),
      detail: commentsRepository.views.useThread(thread.id),
      counts: commentsRepository.views.useThreadCounts("invoice", ["inv-1"])
    }),
    { wrapper }
  )
  await waitFor(() => {
    expect(result.current.list.threads).toHaveLength(1)
    expect(result.current.detail.comments).toHaveLength(1)
    expect(result.current.counts["inv-1"]?.total).toBe(1)
  })
  const { createThread, reply } = createCommentsRepository().endpoints
  await act(async () => {
    await createThread.run(client, { ...onInvoice, comment: { text: "Second" } })
  })
  await waitFor(() => {
    expect(result.current.list.threads).toHaveLength(2)
    expect(result.current.counts["inv-1"]?.total).toBe(2)
  })
  await act(async () => {
    await reply.run(client, { threadId: thread.id, text: "Reply" })
  })
  await waitFor(() => expect(result.current.detail.comments).toHaveLength(2))
})
