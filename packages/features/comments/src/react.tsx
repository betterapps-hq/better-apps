// React hooks over the comments store, with no UI: apps bring their own composer, thread list and pin styles.
import { createHooks, type Repository, useBetterApps, useStore } from "@better-apps/react"
import type { BetterApp, UserProfile } from "better-apps"
import type { BetterAppsClient } from "better-apps/client"
import { useCallback, useEffect, useState } from "react"
import type { Viewer } from "./authors"
import {
  countKey,
  type AppCommentsTypes,
  createCommentsClient,
  listKey,
  type CommentOf,
  type CommentsClient,
  type CommentsState,
  type ListOptions,
  type LoadState,
  type Subject,
  type ThreadOf
} from "./client"
import type { CommentsTypes } from "./options"
import { createCommentsRepository as defineRepository } from "./query"

function views<App>() {
  type Types = AppCommentsTypes<App>
  return {
    useThread: useThread<Types>,
    useThreads: useThreads<Types>,
    useThreadCounts: useThreadCounts<Types>,
    useSuggestMentions: useSuggestMentions<Types>
  }
}

export type CommentsRepository<App = BetterApp> = Repository<ReturnType<typeof defineRepository<App>>["endpoints"]> & {
  views: ReturnType<typeof views<App>>
}

/** Bind once at module scope with the server app's type to narrow the available inputs. */
export function createCommentsRepository<App = BetterApp>(): CommentsRepository<App> {
  return createHooks(defineRepository<App>(), views<App>())
}

export const commentsRepository: CommentsRepository = /* @__PURE__ */ createCommentsRepository()

export * from "./client"

/**
 * The comments client for the nearest `BetterAppsProvider`. Each Better Apps client has one, so every hook shares one
 * store, and so does code that called `createCommentsClient` with the same client, such as a router hydrating a server
 * render's loads. Pass `typeof app` for the app's types.
 */
export function useComments<App = BetterApp>() {
  return createCommentsClient(useBetterApps<BetterAppsClient<App>>())
}

function useCommentsState<Selected>(
  select: (state: CommentsState) => Selected,
  isEqual?: (a: Selected, b: Selected) => boolean
) {
  const comments = useComments()
  return useStore(comments.store as CommentsClient["store"], select, isEqual)
}

const sameItems = <Item,>(a: readonly Item[], b: readonly Item[]) =>
  a.length === b.length && a.every((item, index) => Object.is(item, b[index]))

/** A thread list as hooks return it. */
export interface ThreadsResult<Thread> {
  threads: Thread[]
  state: LoadState
  error: Error | null
  hasMore: boolean
  loadMore(): Promise<void>
  refresh(): Promise<void>
  users: Readonly<Record<string, UserProfile>>
  /**
   * Who's reading, and whether they can comment and moderate, so a page shows the right buttons. `null` until it's
   * known, and again once someone else is reading, so nothing one person typed stays for the next.
   */
  viewer: Viewer | null
}

/** A subject's threads, loaded on first use. A list a server render already loaded isn't fetched again. */
function useThreads<Types extends CommentsTypes = CommentsTypes>(
  subject: Subject<Types["subjectType"]>,
  options: ListOptions = {}
): ThreadsResult<ThreadOf<Types>> {
  const comments = useComments()
  const { subjectType, subjectId } = subject
  const { status, sort } = options
  const key = listKey({ subjectType, subjectId }, { status, sort })
  const list = useCommentsState((state) => state.lists[key])
  const threads = useCommentsState(
    (state) => (state.lists[key]?.ids ?? []).flatMap((id) => (state.threads[id] ? [state.threads[id]] : [])),
    sameItems
  ) as ThreadOf<Types>[]
  const users = useCommentsState((state) => state.users)
  const listState = list?.stale ? undefined : list?.state
  useEffect(() => {
    if (listState === undefined) {
      comments.loadThreads({ subjectType, subjectId }, { status, sort }).catch(() => undefined)
    }
  }, [comments, subjectType, subjectId, status, sort, listState])
  const loadMore = useCallback(
    () => comments.loadMoreThreads({ subjectType, subjectId }, { status, sort }),
    [comments, subjectType, subjectId, status, sort]
  )
  const refresh = useCallback(
    () => comments.loadThreads({ subjectType, subjectId }, { status, sort }),
    [comments, subjectType, subjectId, status, sort]
  )
  return {
    threads,
    state: list?.state ?? "loading",
    error: list?.error ?? null,
    hasMore: Boolean(list?.cursor),
    loadMore,
    refresh,
    users,
    viewer: list?.viewer ?? null
  }
}

/** A thread with its comments, oldest first, loaded on first use. */
function useThread<Types extends CommentsTypes = CommentsTypes>(threadId: string | null) {
  const comments = useComments()
  const thread = useCommentsState((state) => (threadId ? state.threads[threadId] : undefined)) as
    | ThreadOf<Types>
    | undefined
  const loaded = useCommentsState((state) => (threadId ? state.threadComments[threadId] : undefined))
  const messages = useCommentsState(
    (state) =>
      ((threadId && state.threadComments[threadId]?.ids) || []).flatMap((id) =>
        state.comments[id] ? [state.comments[id]] : []
      ),
    sameItems
  ) as CommentOf<Types>[]
  const users = useCommentsState((state) => state.users)
  const pending = useCommentsState((state) => state.pending)
  const loadedState = loaded?.stale ? undefined : loaded?.state
  useEffect(() => {
    if (threadId && loadedState === undefined) {
      comments.loadThread(threadId).catch(() => undefined)
    }
  }, [comments, threadId, loadedState])
  const loadMore = useCallback(async () => {
    if (threadId) {
      await comments.loadMoreComments(threadId)
    }
  }, [comments, threadId])
  return {
    thread,
    comments: messages,
    state: threadId ? (loaded?.state ?? "loading") : ("idle" as LoadState),
    error: loaded?.error ?? null,
    hasMore: Boolean(loaded?.cursor),
    loadMore,
    users,
    /** Who's reading, and whether they can comment and moderate here. `null` until it's known. */
    viewer: loaded?.viewer ?? null,
    /** Whether a thread or comment is still waiting for the server. */
    isPending: (id: string) => pending[id] === true
  }
}

/** Open and total thread counts for many records, such as badges in a table. Long lists are split into calls. */
function useThreadCounts<Types extends CommentsTypes = CommentsTypes>(
  subjectType: Types["subjectType"],
  subjectIds: readonly string[]
): Readonly<Record<string, { open: number; total: number }>> {
  const comments = useComments()
  const idsKey = subjectIds.join("\u0000")
  // Ids with no counts at all, not even loading ones. A reset empties the store, so its ids show up here again.
  const missing = useCommentsState(
    (state) =>
      subjectIds.filter((subjectId) => {
        const count = state.counts[countKey(subjectType, subjectId)]
        return !count || count.stale
      }),
    sameItems
  )
  const counts = useCommentsState(
    (state) =>
      Object.fromEntries(
        subjectIds.flatMap((subjectId) => {
          const count = state.counts[countKey(subjectType, subjectId)]
          return count?.state === "ready" ? [[subjectId, { open: count.open, total: count.total }] as const] : []
        })
      ),
    (a, b) => JSON.stringify(a) === JSON.stringify(b)
  )
  const missingKey = missing.join("\u0000")
  useEffect(() => {
    if (missingKey !== "") {
      comments.loadCounts(subjectType, missingKey.split("\u0000")).catch(() => undefined)
    }
  }, [comments, subjectType, idsKey, missingKey])
  // Counts that failed load again once when the list mounts or changes, rather than after every failure, so a failing
  // server isn't asked in a loop.
  useEffect(() => {
    const state = comments.store.getSnapshot()
    const ids = idsKey === "" ? [] : idsKey.split("\u0000")
    const failed = ids.filter((subjectId) => state.counts[countKey(subjectType, subjectId)]?.state === "error")
    if (failed.length > 0) {
      comments.loadCounts(subjectType, failed).catch(() => undefined)
    }
  }, [comments, subjectType, idsKey])
  return counts
}

/**
 * Mention suggestions for a thread, or for a subject before its thread exists. `search` asks for a query's matches. There
 * are none for guests and others only a share lets in, whose mentions stay plain text.
 */
function useSuggestMentions<Types extends CommentsTypes>(target: { threadId: string } | Subject<Types["subjectType"]>) {
  const comments = useComments()
  const [suggestions, setSuggestions] = useState<UserProfile[]>([])
  const [error, setError] = useState<Error | null>(null)
  const targetKey = JSON.stringify(target)
  // Suggestions are what one person could see, so they go when the store is emptied for someone else.
  useEffect(
    () =>
      comments.onReset(() => {
        setSuggestions([])
        setError(null)
      }),
    [comments]
  )
  const search = useCallback(
    async (query: string) => {
      try {
        const found = await comments.suggestMentions({ ...(JSON.parse(targetKey) as object), query } as never)
        setSuggestions(found)
        setError(null)
        return found
      } catch (caught) {
        setError(caught as Error)
        return []
      }
    },
    [comments, targetKey]
  )
  return { suggestions, error, search }
}
