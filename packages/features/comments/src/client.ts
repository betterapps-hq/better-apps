// The framework-free browser half of comments: a store of threads and comments that any framework binds to, with
// optimistic writes under client-generated ids and live updates through `applyEvent`. It imports no server code.
import type { Anchor } from "@better-apps/anchors"
import {
  refresh as refreshQueries,
  onFeatureReset,
  forget,
  queryClientFor,
  project,
  reload,
  type InfiniteData
} from "@better-apps/query"
import type { Author, BetterApp, UserProfile } from "better-apps"
import {
  BetterAppsClientError,
  refusalStatus,
  untilRemoved,
  type BetterAppsClient,
  type CallOptions,
  type Serialized
} from "better-apps/client"
import type { Viewer } from "./authors"
import type { DeleteResult, EditResult, WriteResult } from "./feature"
import type {
  AnchorInput,
  CommentTarget,
  CommentsOptions,
  CommentsTypes,
  ContentInput,
  CreateThreadInput,
  EditCommentInput,
  ListThreadsInput,
  ReplyInput,
  ShownAuthor,
  SuggestMentionsForNewThreadInput,
  SuggestMentionsInput,
  ThreadTarget,
  TypesOf,
  UpdateAnchorInput,
  UpdateThreadInput
} from "./options"
import { commentReads } from "./queries"
import type { ClientEvent, CommentPage, ThreadCounts, ThreadPage } from "./reads"
import type { ShownComment, ShownThread } from "./shown"
import { ulid } from "./ulid"

export type { Viewer } from "./authors"
export type { ShownComment, ShownThread } from "./shown"
export { isUlid, ulid } from "./ulid"

type CommentsFeatureOf<App> =
  App extends BetterApp<infer Features> ? Extract<Features[number], { id: "comments" }> : never

/** The comments types of an app, from `typeof app`. */
export type AppCommentsTypes<App> =
  CommentsFeatureOf<App> extends { options: infer Options extends CommentsOptions } ? TypesOf<Options> : CommentsTypes

/** A thread as an app's hooks and store have it, with the fields that the app added. */
export type ThreadOf<Types extends CommentsTypes = CommentsTypes> = ShownThread<Types["threadFields"]>

/** A comment as an app's hooks and store have it, with the fields that the app added. */
export type CommentOf<Types extends CommentsTypes = CommentsTypes> = ShownComment<Types["commentFields"], Types["body"]>

/** Which record a list of threads is about. */
export interface Subject<SubjectType extends string = string> {
  subjectType: SubjectType
  subjectId: string
}

/** How a list of threads is filtered and ordered. */
export type ListOptions = Pick<ListThreadsInput, "status" | "sort">

// The workflow only updates lists whose cache key it can reconstruct from subject, status and normalized sort.
function isIndependentList(input: ListThreadsInput) {
  return (
    input.hasAnchor !== undefined ||
    input.anchorKind !== undefined ||
    input.additionalFields !== undefined ||
    input.limit !== undefined ||
    input.sort === "lastActivityAt"
  )
}

/** Where a load stands. `error` holds the client error when it failed. */
export type LoadState = "idle" | "loading" | "ready" | "error"

/** A loaded list of a subject's threads, as ids into `threads`. */
export interface ThreadList {
  stale?: boolean
  subjectType: string
  subjectId: string
  status: "open" | "resolved" | null
  sort: "lastActivityAt" | "createdAt"
  ids: string[]
  cursor: string | null
  state: LoadState
  error: Error | null
  /** Who read it, and what they may do on the record. `null` until it loads. */
  viewer: Viewer | null
}

/** A thread's loaded comments, oldest first, as ids into `comments`. */
export interface ThreadComments {
  stale?: boolean
  ids: string[]
  cursor: string | null
  state: LoadState
  error: Error | null
  /** Who read it, and what they may do in the thread. `null` until it loads. */
  viewer: Viewer | null
}

/** The name a guest gives with a comment. */
export interface GuestName {
  /**
   * The name a guest typed, up to 100 characters. The store keeps it for their next comments until the page reloads, as
   * the `name` of the `viewer`'s author. It does nothing for anyone else.
   */
  guestName?: string | undefined
}

/** Everything the store holds. Dates are `Date`s again, except in additional fields. */
export interface CommentsState<Thread = ShownThread, Message = ShownComment> {
  threads: Readonly<Record<string, Thread>>
  comments: Readonly<Record<string, Message>>
  threadComments: Readonly<Record<string, ThreadComments>>
  lists: Readonly<Record<string, ThreadList>>
  counts: Readonly<Record<string, ThreadCounts & { state: LoadState; stale?: boolean }>>
  /** Names and avatars by user id, from reads. */
  users: Readonly<Record<string, UserProfile>>
  /** Ids of threads and comments written here and not yet confirmed by the server. */
  pending: Readonly<Record<string, true>>
}

/** A store snapshot as JSON carries it, for server rendering. */
export type DehydratedComments = Serialized<CommentsState>

/** Keys a list by its subject and options. */
export function listKey(subject: Subject, options: ListOptions = {}): string {
  const { status = null, sort = "lastActivityAt" } = options
  return JSON.stringify([subject.subjectType, subject.subjectId, status, sort])
}

/** Keys a subject's counts. */
export function countKey(subjectType: string, subjectId: string): string {
  return JSON.stringify([subjectType, subjectId])
}

function isSamePerson(a: Author | null, b: Author | null): boolean {
  if (a === null || b === null) {
    return a === b
  }
  return a.type === "user" || b.type === "user" ? userOf(a) === userOf(b) : a.type === b.type && a.id === b.id
}

/** Where a new pin goes, as reads show it. */
const pinOf = ({ kind, value, version }: AnchorInput): Anchor => ({ kind, value, version: version ?? null })

/** The user an author is, or `null` for anyone without an account. */
const userOf = (author: Author | null | undefined) => (author?.type === "user" ? author.userId : null)

const toDate = (value: unknown) => (typeof value === "string" ? new Date(value) : (value as Date | null))

function reviveThread<Thread>(thread: unknown): Thread {
  const row = thread as Record<string, unknown>
  return {
    ...row,
    createdAt: toDate(row.createdAt),
    lastActivityAt: toDate(row.lastActivityAt),
    resolvedAt: toDate(row.resolvedAt ?? null)
  } as Thread
}

function reviveComment<Message>(comment: unknown): Message {
  const row = comment as Record<string, unknown>
  return {
    ...row,
    createdAt: toDate(row.createdAt),
    editedAt: toDate(row.editedAt ?? null),
    deletedAt: toDate(row.deletedAt ?? null)
  } as Message
}

const empty: CommentsState = {
  threads: {},
  comments: {},
  threadComments: {},
  lists: {},
  counts: {},
  users: {},
  pending: {}
}

function without<Value>(record: Readonly<Record<string, Value>>, ...keys: string[]): Record<string, Value> {
  const copy = { ...record }
  for (const key of keys) {
    delete copy[key]
  }
  return copy
}

const remembered = 1000

/** The comments client: a store plus the actions that fill it. */
export type CommentsClient<Types extends CommentsTypes = CommentsTypes> = ReturnType<
  typeof createCommentsClientFor<Types>
>

const clients = new WeakMap<object, CommentsClient>()

/**
 * Creates the comments store for a Better Apps client. Pass `typeof app` as the client's type to get the app's subject
 * types, anchors, body and additional fields. Each Better Apps client has one store, so calling this again with the
 * same client, as `useComments` does, returns the store already made, with whatever a server render hydrated into it.
 *
 * The store holds what one person could see. When someone else signs in without a page load, call `reset()` or create a
 * new Better Apps client, so they never see the previous person's threads. A read that shows someone else, such as after
 * a session ended in another tab, empties the store by itself. Every write says who its page showed it would belong to,
 * so the server refuses one typed by someone who's gone.
 */
export function createCommentsClient<App = BetterApp>(client: BetterAppsClient<App>) {
  let comments = clients.get(queryClientFor(client))
  if (!comments) {
    comments = createCommentsClientFor(client, (client as BetterAppsClient).$call)
    clients.set(queryClientFor(client), comments)
  }
  return comments as unknown as CommentsClient<AppCommentsTypes<App>>
}

function createCommentsClientFor<Types extends CommentsTypes>(
  client: object,
  call: (feature: string, action: string, input: unknown, options: CallOptions) => Promise<unknown>
) {
  type Thread = ThreadOf<Types>
  type Message = CommentOf<Types>
  type State = CommentsState<Thread, Message>
  const cache = queryClientFor(client)
  const endpoints = commentReads().endpoints
  const { listThreads, thread: detail, threadCounts } = endpoints
  // reset() cancels calls still under way, so one waiting on its headers never goes out as the next person.
  let calls = new AbortController()
  const run = (action: string, input: unknown) => call("comments", action, input, { signal: calls.signal })
  const applied: string[] = []
  const resetListeners = new Set<() => void>()
  // Reads and live events update the confirmed state. A refused write removes only its own preview.
  type Change = (state: State) => State
  const previews = new Set<Change>()

  // The list and detail queries own their pages. Only unattached live events need a separate entry.
  const detached = ["comments", "unlisted"]
  const { snapshot: store, notify } = project<State>(client, "comments", () => {
    let current = readDiscussion()
    for (const preview of previews) {
      current = preview(current)
    }
    return current
  })
  // Keep mounted reads in a loading state until the previous viewer has been cleared.
  function hiddenDiscussion(): State {
    const waiting = { ids: [], cursor: null, viewer: null, state: "loading" as const, error: null }
    const lists: Record<string, ThreadList> = {}
    const threadComments: Record<string, ThreadComments> = {}
    for (const {
      queryKey: [, action, input]
    } of cache.getQueryCache().findAll({ queryKey: ["comments"] })) {
      if (action === "getThread") {
        threadComments[(input as ThreadTarget).threadId] = waiting
      }
      if (action === "listThreads" && !isIndependentList(input as ListThreadsInput)) {
        const target = input as Subject & ListOptions
        lists[listKey(target, target)] = {
          ...target,
          ...waiting,
          status: target.status ?? null,
          sort: target.sort ?? "lastActivityAt"
        }
      }
    }
    return { ...(empty as State), lists, threadComments }
  }
  function readDiscussion(): State {
    const extra = cache.getQueryData<Pick<State, "threads" | "comments">>(detached)
    const threads: Record<string, Thread> = { ...extra?.threads }
    const comments: Record<string, Message> = { ...extra?.comments }
    const lists: Record<string, ThreadList> = {}
    const threadComments: Record<string, ThreadComments> = {}
    const counts: Record<string, ThreadCounts & { state: LoadState; stale?: boolean }> = {}
    const users: Record<string, UserProfile> = {}
    // The same thread can appear in several lists and its detail. Apply the newest answer last.
    const entries = cache.getQueryCache().findAll({ queryKey: ["comments"] })
    entries.sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt)
    for (const {
      state,
      queryKey: [, action, input]
    } of entries) {
      if (state.status === "pending" && state.fetchStatus === "idle") {
        continue
      }
      const stale = state.isInvalidated && state.fetchStatus === "idle"
      const progress = state.fetchStatus === "fetching" ? "loading" : "ready"
      const status: LoadState = state.error ? "error" : progress
      if (action === "listThreads" && !isIndependentList(input as ListThreadsInput)) {
        const { subjectType, subjectId, sort = "lastActivityAt", status: filter } = input as Subject & ListOptions
        const pages = (state.data as InfiniteData<ThreadPage<Thread>> | undefined)?.pages ?? []
        const ids = new Set<string>()
        for (const page of pages) {
          for (const row of page.threads) {
            threads[row.id] = reviveThread(row)
            ids.add(row.id)
          }
          Object.assign(users, page.users)
        }
        const page = pages.at(-1)
        if (page && isSomeoneElse({ subjectType, subjectId }, page.viewer.author)) {
          return hiddenDiscussion()
        }
        const list = {
          subjectType,
          subjectId,
          status: filter ?? null,
          sort,
          ids: [...ids],
          cursor: page?.cursor ?? null,
          viewer: page?.viewer ?? null,
          error: state.error,
          state: status,
          ...(stale && { stale })
        }
        lists[listKey(list, { status: filter, sort })] = list
      }
      if (action === "getThread") {
        const { threadId } = input as ThreadTarget
        const page = state.data as (CommentPage<Message> & { thread: Thread }) | undefined
        if (page?.thread && page.viewer && isSomeoneElse(page.thread, page.viewer.author)) {
          return hiddenDiscussion()
        }
        if (page?.thread) {
          threads[threadId] = reviveThread(page.thread)
        }
        for (const row of page?.comments ?? []) {
          comments[row.id] = reviveComment(row)
        }
        Object.assign(users, page?.users)
        threadComments[threadId] = {
          ids: page?.comments.map((row) => row.id) ?? [],
          cursor: page?.cursor ?? null,
          viewer: page?.viewer ?? null,
          error: state.error,
          state: status,
          ...(stale && { stale })
        }
      }
      if (action === "countThreads") {
        const { subjectType, subjectId } = input as Subject
        counts[countKey(subjectType, subjectId)] = {
          ...((state.data as ThreadCounts | null) ?? { open: 0, total: 0 }),
          ...(stale && { stale }),
          state: state.data !== undefined ? "ready" : status
        }
      }
    }
    return { threads, comments, lists, threadComments, counts, users, pending: {} }
  }

  // Cache the wire representation, including ISO timestamps.
  const toJson = (value: object): unknown => {
    const json = JSON.stringify(value)
    return JSON.parse(json)
  }
  function update(change: Change) {
    const current = readDiscussion()
    const next = change(current)
    if (next === current) {
      notify()
      return
    }
    const threads = { ...next.threads }
    const comments = { ...next.comments }
    const { users } = next
    for (const [key, list] of Object.entries(next.lists)) {
      const { subjectType, subjectId, status, sort, viewer, cursor } = list
      const queryKey = listThreads.key({
        subjectType,
        subjectId,
        status: status ?? undefined,
        sort: sort === "lastActivityAt" ? undefined : sort
      })
      const rows = list.ids.flatMap((id) => (next.threads[id] ? [next.threads[id]] : []))
      for (const row of rows) {
        delete threads[row.id]
      }
      if (list.state === "error" && refusalStatus(list.error)) {
        deny(queryKey, list.error)
      } else if (
        list.state === "ready" &&
        (list !== current.lists[key] || rows.some((row) => current.threads[row.id] !== row))
      ) {
        cache.setQueryData(queryKey, toJson({ pages: [{ threads: rows, cursor, viewer, users }], pageParams: [null] }))
      }
    }
    for (const [threadId, page] of Object.entries(next.threadComments)) {
      const thread = next.threads[threadId]
      const { viewer, cursor } = page
      const queryKey = detail.key({ threadId })
      if (page.state === "error" && refusalStatus(page.error)) {
        deny(queryKey, page.error)
      }
      if (!thread || page.state !== "ready") {
        continue
      }
      const rows = page.ids.flatMap((id) => (next.comments[id] ? [next.comments[id]] : []))
      delete threads[threadId]
      for (const row of rows) {
        delete comments[row.id]
      }
      if (
        current.threadComments[threadId] !== page ||
        thread !== current.threads[threadId] ||
        rows.some((row) => current.comments[row.id] !== row)
      ) {
        cache.setQueryData(queryKey, toJson({ thread, comments: rows, cursor, viewer, users }))
      }
    }
    for (const threadId of Object.keys(current.threadComments)) {
      if (!next.threadComments[threadId]) {
        cache.removeQueries({ queryKey: detail.key({ threadId }), exact: true })
      }
    }
    for (const [key, count] of Object.entries(next.counts)) {
      if (current.counts[key] === count) {
        continue
      }
      const [subjectType, subjectId] = JSON.parse(key) as [string, string]
      const queryKey = threadCounts.key({ subjectType, subjectId })
      if (count.state === "ready") {
        cache.setQueryData(queryKey, { total: count.total, open: count.open })
      }
      if (count.state === "error") {
        deny(queryKey, refusals.get(key)?.error)
      }
    }
    if (Object.keys(threads).length || Object.keys(comments).length) {
      cache.setQueryData(detached, { threads, comments })
    } else {
      cache.removeQueries({ queryKey: detached })
    }
    notify()
  }
  function deny(queryKey: readonly unknown[], error: Error | null | undefined) {
    const query = cache.getQueryCache().find({ queryKey })
    if (!query || !refusalStatus(error)) {
      return
    }
    void query.cancel({ silent: true })
    query.setState({ ...query.state, data: undefined, error, fetchStatus: "idle", status: "error" })
  }
  let generation = 0
  const scoped = () => {
    const started = generation
    return (change: (state: State) => State) => {
      if (started === generation) {
        update(change)
      }
    }
  }

  // Who each record, by `countKey`, and each thread was last shown as belonging to. It outlives what the store empties by
  // itself, so a write from a composer left open still says who typed it.
  const shown = new Map<string, Author | null>()
  // The thread that said who each record was shown to, or `null` for a list.
  const shownBy = new Map<string, string | null>()
  // Who read what the store holds of each record.
  const readers = new Map<string, Author | null>()
  let guestName = ""

  // A list, thread and count for the same record can arrive in any order.
  let revision = 0
  const refusals = new Map<string, { at: number; error: Error }>()
  const refusalSince = (key: string, since: number) => {
    const refusal = refusals.get(key)
    return refusal && refusal.at > since ? refusal.error : null
  }
  const subjectRefusal = (subject: Subject, since: number) =>
    refusalSince(countKey(subject.subjectType, subject.subjectId), since)
  const threadRefusal = (thread: Thread, since: number) =>
    refusalSince(thread.id, since) ?? subjectRefusal(thread, since)

  // An automatic reset must preserve the author of a composer that is still open.
  let replacement: State | undefined
  function clear(next: State = empty as State) {
    replacement = next
    forget(client, "comments")
  }
  onFeatureReset(client, "comments", () => {
    const next = replacement
    replacement = undefined
    if (!next) {
      shown.clear()
      shownBy.clear()
    }
    generation += 1
    calls.abort()
    calls = new AbortController()
    applied.length = 0
    previews.clear()

    readers.clear()
    refusals.clear()
    guestName = ""
    if (next && next !== empty) {
      update(() => next)
    }
    notify()
    for (const listener of Array.from(resetListeners)) {
      listener()
    }
  })

  /**
   * Whether a read shows someone else than the store's other reads. A guest, or a person a share was made for, has
   * another id on every record, so across records only users can be told apart from the rest.
   */
  const isSomeoneElse = ({ subjectType, subjectId }: Subject, author: Author | null) => {
    const key = countKey(subjectType, subjectId)
    const [other] = readers.values()
    return (
      (readers.has(key) && !isSamePerson(readers.get(key) ?? null, author)) ||
      (other !== undefined && userOf(other) !== userOf(author))
    )
  }

  /**
   * Remembers who a read was for, on the threads it showed and on their record, whose new threads are theirs. A list
   * always says who that is. A thread, `by`, says so where no list has, and then only it or a list can say otherwise: a
   * composer it was shown with may still be open when another thread loads for someone else.
   */
  const showedTo = (
    { subjectType, subjectId }: Subject,
    { author }: Viewer,
    threadIds: readonly string[],
    by: string | null
  ) => {
    const key = countKey(subjectType, subjectId)
    readers.set(key, author)
    for (const threadId of threadIds) {
      shown.set(threadId, author)
    }
    if (by === null || !shown.has(key) || shownBy.get(key) === by) {
      shown.set(key, author)
      shownBy.set(key, by)
    }
  }

  /** A guest's name isn't the server's to know, so it comes from what they typed last. */
  const withName = <Shown extends Author | null | undefined>(author: Shown, name = guestName): Shown =>
    author?.type === "guest" ? { ...author, name } : author

  const namedViewer = (viewer: Viewer): Viewer =>
    viewer.author?.type === "guest" && viewer.author.name !== guestName
      ? { ...viewer, author: withName(viewer.author) }
      : viewer

  /** Shows a guest by the name they typed last in everything loaded, whatever a read or an earlier state had. */
  const named = (state: State): State => {
    const renamed = <Read extends { viewer: Viewer | null }>(reads: Readonly<Record<string, Read>>) =>
      Object.fromEntries(
        Object.entries(reads).map(([key, read]) => [key, { ...read, viewer: read.viewer && namedViewer(read.viewer) }])
      )
    return { ...state, lists: renamed(state.lists), threadComments: renamed(state.threadComments) }
  }

  /**
   * Who a write belongs to: the author it names, or else whoever its page last showed, by its thread or the thread's
   * record. An author it names keeps the name it has, unless a guest typed one with the write.
   */
  const writerOf = (
    { author }: ShownAuthor,
    threadId: string | undefined,
    subject?: Subject,
    typed?: string
  ): Author | null | undefined => {
    if (author !== undefined) {
      return typed === undefined ? author : withName(author, typed)
    }
    if (threadId !== undefined && shown.has(threadId)) {
      return withName(shown.get(threadId), typed)
    }
    return subject && withName(shown.get(countKey(subject.subjectType, subject.subjectId)), typed)
  }

  /** Keeps the name a guest typed for their next comments, once the server has taken one with it. */
  const rememberName = (typed: string | undefined) => {
    if (typed === undefined || typed.trim() === guestName) {
      return
    }
    guestName = typed.trim()
    update(named)
  }

  /**
   * Keeps a thread's place in its subject's lists: a new thread goes on top, a new comment moves its thread to the top
   * of lists by activity, and a thread leaves lists whose status it no longer has. A thread a list hasn't loaded is
   * only added when it's new or just had activity, since its place is otherwise unknown.
   */
  const placeThread = (state: State, thread: Thread, change: { isNew?: boolean; bump?: boolean }): State => {
    const lists = { ...state.lists }
    for (const [key, list] of Object.entries(state.lists)) {
      if (list.subjectType !== thread.subjectType || list.subjectId !== thread.subjectId) {
        continue
      }
      const present = list.ids.includes(thread.id)
      const rest = list.ids.filter((id) => id !== thread.id)
      const toTop = change.isNew === true || (change.bump === true && list.sort === "lastActivityAt")
      if (list.status !== null && list.status !== thread.status) {
        lists[key] = present ? { ...list, ids: rest } : list
      } else if (toTop) {
        lists[key] = { ...list, ids: [thread.id, ...rest] }
      }
    }
    return { ...state, lists }
  }

  const countChange = (state: State, thread: Thread, total: number, open: number): State => {
    const key = countKey(thread.subjectType, thread.subjectId)
    const counts = state.counts[key]
    // Counts still loading arrive from the server with the change in them, or without it, and replace these anyway.
    if (counts?.state !== "ready") {
      return state
    }
    return {
      ...state,
      counts: { ...state.counts, [key]: { ...counts, total: counts.total + total, open: counts.open + open } }
    }
  }

  const putThread = (state: State, thread: Thread): State => ({
    ...state,
    threads: { ...state.threads, [thread.id]: thread }
  })

  const putComment = (state: State, comment: Message, append: boolean): State => {
    const loaded = state.threadComments[comment.threadId]
    const threadComments =
      append && loaded && !loaded.ids.includes(comment.id)
        ? { ...state.threadComments, [comment.threadId]: { ...loaded, ids: [...loaded.ids, comment.id] } }
        : state.threadComments
    return { ...state, comments: { ...state.comments, [comment.id]: comment }, threadComments }
  }

  // Refreshing a first page replaces its list of ids. Earlier pages and live replies can still be in the store.
  const withoutThreads = (state: State, removed: ReadonlySet<string>) => {
    const threads = without(state.threads, ...removed)
    const comments = Object.fromEntries(
      Object.entries(state.comments).filter(([, comment]) => !removed.has(comment.threadId))
    )
    return { threads, comments, users: Object.keys(threads).length ? state.users : {} }
  }

  const removeThread = (state: State, threadId: string): State => {
    const thread = state.threads[threadId]
    let next: State = {
      ...state,
      ...withoutThreads(state, new Set([threadId])),
      threadComments: without(state.threadComments, threadId),
      lists: Object.fromEntries(
        Object.entries(state.lists).map(([key, list]) => [
          key,
          { ...list, ids: list.ids.filter((id) => id !== threadId) }
        ])
      )
    }
    if (thread) {
      next = countChange(next, thread, -1, thread.status === "open" ? -1 : 0)
    }
    return next
  }

  // A subject can be open under several filters and in a thread panel at the same time.
  const refuse = (error: Error, subject?: Subject, threadId?: string) => {
    const status = refusalStatus(error)
    if (!status) {
      return
    }
    const failed = { ids: [], cursor: null, state: "error" as const, error, viewer: null }
    if (status === 401) {
      const { lists, threadComments, counts } = store.getSnapshot()
      clear({
        ...(empty as State),
        lists: Object.fromEntries(Object.entries(lists).map(([key, list]) => [key, { ...list, ...failed }])),
        threadComments: Object.fromEntries(Object.keys(threadComments).map((id) => [id, failed])),
        counts: Object.fromEntries(Object.keys(counts).map((key) => [key, { open: 0, total: 0, state: "error" }]))
      })
      return
    }
    update((state) => {
      if (!subject) {
        if (!threadId) {
          return state
        }
        refusals.set(threadId, { at: ++revision, error })
        const next = removeThread(state, threadId)
        return { ...next, threadComments: { ...next.threadComments, [threadId]: failed } }
      }
      const matches = (item: Subject) =>
        item.subjectType === subject.subjectType && item.subjectId === subject.subjectId
      const key = countKey(subject.subjectType, subject.subjectId)
      refusals.set(key, { at: ++revision, error })
      const denied = new Set(
        Object.values(state.threads)
          .filter(matches)
          .map(({ id }) => id)
      )
      return {
        ...state,
        ...withoutThreads(state, denied),
        lists: Object.fromEntries(
          Object.entries(state.lists).map(([id, list]) => [id, matches(list) ? { ...list, ...failed } : list])
        ),
        threadComments: { ...state.threadComments, ...Object.fromEntries(Array.from(denied, (id) => [id, failed])) },
        counts: { ...state.counts, [key]: { open: 0, total: 0, state: "error" } }
      }
    })
  }

  /** Shows a write's change while `send` is under way, and undoes it when the server refuses it. */
  async function write<Output>(
    thread: Thread | undefined,
    send: () => Promise<unknown>,
    change: (state: State) => State,
    ids: readonly string[],
    confirm: (state: State, output: Output) => State
  ): Promise<Output> {
    const apply = scoped()
    const signal = calls.signal
    const since = revision
    // A refusal invalidates both the preview and its eventual confirmation. If the thread
    // was already gone when the write started, we cannot rule out a match by subject.
    const refused = () => (thread ? threadRefusal(thread, since) !== null : revision !== since)
    const pending = Object.fromEntries(ids.map((id) => [id, true as const]))
    const preview = (state: State) =>
      refused() ? state : { ...change(state), pending: { ...state.pending, ...pending } }
    previews.add(preview)
    apply((state) => state)
    let output: Output
    try {
      output = (await send()) as Output
    } catch (error) {
      previews.delete(preview)
      apply((state) => state)
      throw error
    }
    previews.delete(preview)
    apply((state) => (refused() ? state : confirm(change(state), output)))
    if (!signal.aborted) {
      const filtered = cache.getQueryCache().findAll({
        queryKey: ["comments", "listThreads"],
        predicate: ({ queryKey }) => isIndependentList(queryKey[2] as ListThreadsInput)
      })
      await refreshQueries(client, [
        ["comments", "listComments"],
        ["comments", "getComment"],
        ...filtered.map(({ queryKey }) => queryKey)
      ])
    }
    return output
  }

  const existing = (threadId: string) => {
    const thread = store.getSnapshot().threads[threadId]
    if (!thread) {
      throw new Error(`Load thread ${threadId} before changing it.`)
    }
    return thread
  }

  return {
    store,

    /** Loads the first page of a subject's threads. */
    async loadThreads(subject: Subject<Types["subjectType"]>, options: ListOptions = {}) {
      await loadPage(subject, options, null)
    },

    /** Loads the next page of a list loaded with `loadThreads`. */
    async loadMoreThreads(subject: Subject<Types["subjectType"]>, options: ListOptions = {}) {
      const key = listKey(subject, options)
      const list = store.getSnapshot().lists[key]
      if (!list?.cursor || list.state === "loading") {
        return
      }
      await loadPage(subject, options, list.cursor)
    },

    /** Loads a thread and the first page of its comments. */
    async loadThread(threadId: string) {
      await loadComments(threadId, null)
    },

    /** Loads the next page of a thread's comments. */
    async loadMoreComments(threadId: string) {
      const loaded = store.getSnapshot().threadComments[threadId]
      if (loaded?.cursor && loaded.state !== "loading") {
        await loadComments(threadId, loaded.cursor)
      }
    },

    /**
     * Loads open and total counts for many subjects, at most 50 per call. A subject the viewer can't see has none, so
     * it counts as zero.
     */
    async loadCounts(subjectType: Types["subjectType"], subjectIds: readonly string[]) {
      const started = generation
      await Promise.all(
        [...new Set(subjectIds)].map(async (subjectId) => {
          const target = { subjectType, subjectId }
          try {
            await reload(client, threadCounts, target)
          } catch (error) {
            if (started === generation) {
              refuse(error as Error, target)
            }
            throw error
          }
        })
      )
    },

    /** Starts a thread. It shows at once under its final id, and is rolled back if the server refuses it. */
    async createThread(input: CreateThreadInput<Types> & ShownAuthor & GuestName) {
      const { subjectType, subjectId, visibility, anchor, metadata, additionalFields, guestName: typed } = input
      const { text, body, additionalFields: commentFields } = input.comment
      const id = input.id ?? ulid()
      const commentId = input.comment.id ?? ulid()
      const author = writerOf(input, undefined, input, typed)
      shown.set(id, author ?? null)
      const now = new Date()
      const thread = {
        id,
        orgId: null,
        subjectType,
        subjectId,
        visibility: visibility ?? "default",
        anchor: anchor ? pinOf(anchor) : null,
        status: "open",
        resolvedAt: null,
        resolvedBy: null,
        resolvedByType: null,
        createdBy: null,
        createdByType: author?.type ?? "user",
        createdAt: now,
        lastActivityAt: now,
        commentCount: 1,
        metadata: metadata ?? null,
        ...additionalFields
      } as unknown as Thread
      const comment = draftComment(commentId, thread, input.comment, now, author)
      const sent = {
        author,
        id,
        subjectType,
        subjectId,
        visibility,
        anchor,
        metadata,
        additionalFields,
        comment: { id: commentId, text, body, additionalFields: commentFields }
      }
      const output = await write<WriteResult<unknown, unknown>>(
        thread,
        () => run("createThread", sent),
        (state) => {
          // A live event can deliver the new thread before the write returns.
          const known = state.threads[id]
          let next = known ? state : putComment(putThread(state, thread), comment, false)
          if (!next.threadComments[id]) {
            next = {
              ...next,
              threadComments: {
                ...next.threadComments,
                [id]: { ids: [commentId], cursor: null, state: "ready", error: null, viewer: viewerOn(state, input) }
              }
            }
          }
          return known ? next : countChange(placeThread(next, thread, { isNew: true }), thread, 1, 1)
        },
        [id, commentId],
        (state, result) =>
          putComment(putThread(state, reviveThread(result.thread)), reviveComment(result.comment), false)
      )
      rememberName(typed)
      if (store.getSnapshot().threadComments[id]?.viewer === null) {
        // No list said what whoever started it can do there, so the thread itself has to.
        loadComments(id, null).catch(() => undefined)
      }
      return {
        thread: reviveThread<Thread>(output.thread),
        comment: reviveComment<Message>(output.comment),
        droppedMentions: output.droppedMentions
      }
    },

    /** Replies to a thread, reopening it if it was resolved. */
    async reply(input: ReplyInput<Types> & ShownAuthor & GuestName) {
      const { threadId, text, body, additionalFields, guestName: typed } = input
      // A thread the store emptied by itself is still sent to, so the server says why whoever typed this can't post it.
      const thread = shown.has(threadId) ? store.getSnapshot().threads[threadId] : existing(threadId)
      const id = input.id ?? ulid()
      const now = new Date()
      const author = writerOf(input, threadId, thread, typed)
      const output = await write<WriteResult<unknown, unknown>>(
        thread,
        () => run("reply", { author, threadId, id, text, body, additionalFields }),
        (state) => {
          if (!thread || state.comments[id]) {
            return state
          }
          const comment = draftComment(id, thread, input, now, author)
          const bumped = {
            ...thread,
            status: "open",
            resolvedAt: null,
            resolvedBy: null,
            resolvedByType: null,
            commentCount: thread.commentCount + 1,
            lastActivityAt: now
          } as Thread
          const reopened = thread.status === "resolved" ? 1 : 0
          return countChange(
            placeThread(putComment(putThread(state, bumped), comment, true), bumped, { bump: true }),
            bumped,
            0,
            reopened
          )
        },
        [id],
        (state, result) =>
          putComment(putThread(state, reviveThread(result.thread)), reviveComment(result.comment), true)
      )
      rememberName(typed)
      return {
        thread: reviveThread<Thread>(output.thread),
        comment: reviveComment<Message>(output.comment),
        droppedMentions: output.droppedMentions
      }
    },

    /** Changes what a comment says. Without a `body`, it has none any more. */
    async editComment(input: EditCommentInput<Types> & ShownAuthor) {
      const { commentId, text, body } = input
      const { comment, thread, author } = writtenBy(input)
      const edited = comment && { ...comment, text, body: body ?? null, editedAt: new Date() }
      const output = await write<EditResult<unknown>>(
        thread,
        () => run("editComment", { author, commentId, text, body }),
        (state) => (edited ? putComment(state, edited as Message, false) : state),
        [commentId],
        (state, result) => putComment(state, reviveComment(result.comment), false)
      )
      return { comment: reviveComment<Message>(output.comment), droppedMentions: output.droppedMentions }
    },

    async deleteComment(input: CommentTarget & ShownAuthor) {
      const { commentId } = input
      const { thread, author } = writtenBy(input)
      const deletedAt = new Date()
      const output = await write<DeleteResult<unknown>>(
        thread,
        () => run("deleteComment", { author, commentId }),
        (state) => {
          const comment = state.comments[commentId]
          const thread = comment && state.threads[comment.threadId]
          if (!comment || !thread || comment.deletedAt) {
            return state
          }
          const deleted = { ...comment, text: "", body: null, deletedAt }
          return putThread(putComment(state, deleted, false), { ...thread, commentCount: thread.commentCount - 1 })
        },
        [commentId],
        (state, result) => {
          const deleted = reviveComment<Message>(result.comment)
          return result.threadDeleted ? removeThread(state, deleted.threadId) : putComment(state, deleted, false)
        }
      )
      return { comment: reviveComment<Message>(output.comment), threadDeleted: output.threadDeleted }
    },

    resolveThread: (input: ThreadTarget & ShownAuthor) => setStatus("resolveThread", input, "resolved"),
    reopenThread: (input: ThreadTarget & ShownAuthor) => setStatus("reopenThread", input, "open"),

    async updateThread(input: UpdateThreadInput<Types> & ShownAuthor) {
      const { threadId, metadata, visibility, additionalFields } = input
      const thread = existing(threadId)
      const changed = {
        ...thread,
        ...additionalFields,
        ...(metadata === undefined ? {} : { metadata }),
        ...(visibility === undefined ? {} : { visibility })
      } as Thread
      return confirmThread("updateThread", input, { metadata, visibility, additionalFields }, changed)
    },

    /** Pins a thread to a spot on its subject. */
    async updateAnchor(input: UpdateAnchorInput<Types> & ShownAuthor) {
      const { threadId, anchor } = input
      const changed = { ...existing(threadId), anchor: pinOf(anchor) } as Thread
      return confirmThread("updateAnchor", input, { anchor }, changed)
    },

    /** Takes a thread off its spot, so it's on the whole subject. */
    async removeAnchor(input: ThreadTarget & ShownAuthor) {
      const changed = { ...existing(input.threadId), anchor: null } as Thread
      return confirmThread("removeAnchor", input, {}, changed)
    },

    /** Deletes a thread. One that's gone already, such as from another tab, is also done. */
    async deleteThread(input: ThreadTarget & ShownAuthor): Promise<void> {
      const { threadId } = input
      const thread = store.getSnapshot().threads[threadId]
      const author = writerOf(input, threadId, thread)
      await write(
        thread,
        () => untilRemoved(run("deleteThread", { author, threadId })),
        (state) => removeThread(state, threadId),
        [threadId],
        (state) => state
      )
    },

    /**
     * Suggests users to mention in a thread, or on a subject before its thread exists. A search that a `reset()`
     * overtakes suggests nobody, since it ran as the previous person.
     */
    async suggestMentions(
      input: SuggestMentionsInput | SuggestMentionsForNewThreadInput<Types["subjectType"]>
    ): Promise<UserProfile[]> {
      const { query } = input
      const started = generation
      try {
        const { users } = (await ("threadId" in input
          ? run("suggestMentions", { threadId: input.threadId, query })
          : run("suggestMentionsForNewThread", {
              subjectType: input.subjectType,
              subjectId: input.subjectId,
              query
            }))) as { users: UserProfile[] }
        return started === generation ? users : []
      } catch (error) {
        if (started !== generation) {
          return []
        }
        throw error
      }
    },

    /**
     * Applies a live update from `toClientEvent`. Events it has already applied, and comments it already has, are
     * ignored, so an event that arrives before the server's own answer doesn't duplicate a comment. A deleted comment
     * stays deleted when an older event about it arrives late.
     */
    applyEvent(event: ClientEvent | Serialized<ClientEvent>) {
      if (applied.includes(event.id)) {
        return
      }
      void refreshQueries(client, [
        ["comments", "listComments"],
        ["comments", "getComment"]
      ])
      applied.push(event.id)
      applied.splice(0, Math.max(0, applied.length - remembered))
      const thread = reviveThread<Thread>(event.thread)
      update((state) => {
        if (event.type === "thread.deleted") {
          return removeThread(state, thread.id)
        }
        const comment = "comment" in event ? reviveComment<Message>(event.comment) : null
        // Events can come out of order, and an edit that arrives late mustn't bring back a deleted comment.
        if (comment && !comment.deletedAt && state.comments[comment.id]?.deletedAt) {
          return state
        }
        const known = state.threads[thread.id]
        let next = putThread(state, thread)
        if (comment) {
          next = putComment(next, comment, true)
        }
        const isNew = event.type === "thread.created" && !known
        if (isNew) {
          next = countChange(next, thread, 1, thread.status === "open" ? 1 : 0)
        } else if (known && known.status !== thread.status) {
          next = countChange(next, thread, 0, thread.status === "open" ? 1 : -1)
        }
        return placeThread(next, thread, { isNew, bump: event.type === "comment.created" })
      })
    },

    /** The store's state as JSON can carry it, to send a server render's loads to the browser. */
    dehydrate(): DehydratedComments {
      // Through JSON on purpose, so dates become the strings a server render sends. Only loaded counts go, since the
      // browser loads counts it doesn't have and would keep ones marked loading or failed.
      const state = store.getSnapshot()
      const counts = Object.fromEntries(Object.entries(state.counts).filter(([, count]) => count.state === "ready"))
      const json = JSON.stringify({ ...state, counts, pending: {} })
      return JSON.parse(json) as DehydratedComments
    },

    /**
     * Empties the store, such as when the signed-in person changes without a page load. Lists and threads that are on
     * screen load again for the new person. Calls still under way are cancelled and reject with an `ABORTED` error. The
     * store also does this by itself when a read shows someone else than the last one did.
     */
    reset() {
      forget(client, "comments")
    },

    /**
     * Calls `listener` each time the store is emptied, by `reset()` or by itself, such as to clear state kept outside the
     * store that the previous person could see or typed. Returns a function that stops it.
     */
    onReset(listener: () => void) {
      resetListeners.add(listener)
      return () => {
        resetListeners.delete(listener)
      }
    },

    /**
     * Merges a snapshot from `dehydrate`, such as one a server render loaded. One read by someone else than the store's
     * own reads empties the store instead, and what's on screen loads again.
     */
    hydrate(snapshot: DehydratedComments) {
      const reads = [
        ...Object.values(snapshot.lists).map((list) => ({
          subject: list,
          viewer: list.viewer,
          threadIds: list.ids,
          by: null
        })),
        ...Object.entries(snapshot.threadComments).map(([threadId, loaded]) => ({
          subject: snapshot.threads[threadId],
          viewer: loaded.viewer,
          threadIds: [threadId],
          by: threadId
        }))
      ].flatMap(({ subject, viewer, ...read }) => (subject && viewer ? [{ subject, viewer, ...read }] : []))
      if (reads.some(({ subject, viewer }) => isSomeoneElse(subject, viewer.author))) {
        clear()
        return
      }
      for (const { subject, viewer, threadIds, by } of reads) {
        showedTo(subject, viewer, threadIds, by)
      }
      const merged = (state: State): State => ({
        threads: {
          ...state.threads,
          ...Object.fromEntries(
            Object.entries(snapshot.threads).map(([id, thread]) => [id, reviveThread<Thread>(thread)])
          )
        },
        comments: {
          ...state.comments,
          ...Object.fromEntries(
            Object.entries(snapshot.comments).map(([id, comment]) => [id, reviveComment<Message>(comment)])
          )
        },
        threadComments: { ...state.threadComments, ...(snapshot.threadComments as Record<string, ThreadComments>) },
        lists: { ...state.lists, ...(snapshot.lists as Record<string, ThreadList>) },
        counts: {
          ...state.counts,
          ...Object.fromEntries(Object.entries(snapshot.counts).filter(([, count]) => count.state === "ready"))
        },
        users: { ...state.users, ...(snapshot.users as Record<string, UserProfile>) },
        pending: state.pending
      })
      // A server render never knows the name a guest typed.
      update((state) => named(merged(state)))
    }
  }

  function draftComment(
    id: string,
    thread: Thread,
    input: ContentInput & { additionalFields?: object | undefined },
    now: Date,
    author: Author | null | undefined
  ): Message {
    return {
      id,
      threadId: thread.id,
      orgId: thread.orgId,
      authorType: author?.type ?? "user",
      authorId: null,
      authorName: author && author.type !== "user" ? author.name : null,
      text: input.text,
      body: input.body ?? null,
      createdAt: now,
      editedAt: null,
      deletedAt: null,
      metadata: null,
      ...input.additionalFields,
      mine: true
    } as unknown as Message
  }

  /** A comment a write targets, its thread, and who the write belongs to. */
  function writtenBy(input: CommentTarget & ShownAuthor) {
    const { comments, threads } = store.getSnapshot()
    const comment = comments[input.commentId]
    const thread = comment && threads[comment.threadId]
    return { comment, thread, author: writerOf(input, comment?.threadId, thread) }
  }

  /** Who the store's lists of a record were read by, for a thread that starts there. */
  function viewerOn(state: State, { subjectType, subjectId }: Subject): Viewer | null {
    const list = Object.values(state.lists).find(
      (found) => found.subjectType === subjectType && found.subjectId === subjectId && found.viewer !== null
    )
    return list?.viewer ?? null
  }

  /** Loads a page of a list: the first one, or the one after `cursor`. */
  async function loadPage(subject: Subject, options: ListOptions, cursor: string | null): Promise<void> {
    const since = revision
    const { subjectType, subjectId } = subject
    const { status, sort } = options
    const input = { subjectType, subjectId, status, sort: sort === "lastActivityAt" ? undefined : sort }
    const started = generation
    try {
      if (cursor) {
        await listThreads.more(client, input)
      } else {
        await cache.infiniteQuery({ ...listThreads.options(client, input), staleTime: 0, pages: 1 })
      }
    } catch (error) {
      if (started !== generation) {
        throw aborted()
      }
      refuse(error as Error, subject)
      throw error
    }
    if (started !== generation || subjectRefusal(subject, since)) {
      return
    }
    const page = cache.getQueryData<InfiniteData<ThreadPage<Thread>>>(listThreads.key(input))?.pages.at(-1)
    if (!page) {
      return
    }
    if (isSomeoneElse(subject, page.viewer.author)) {
      clear()
      return loadPage(subject, options, null)
    }
    showedTo(
      subject,
      page.viewer,
      page.threads.map((thread) => thread.id),
      null
    )
    if (guestName) {
      update(named)
    }
  }

  function aborted() {
    return new BetterAppsClientError("ABORTED", "The request was cancelled.", { status: 0 })
  }

  async function loadComments(threadId: string, cursor: string | null): Promise<void> {
    const since = revision
    const started = generation
    const target = { threadId }
    const key = detail.key(target)
    const current = cache.getQueryData<CommentPage<Message> & { thread: Thread }>(key)
    try {
      if (cursor && current) {
        const extra = await endpoints.listComments
          .options(client, target)
          .queryFn({ signal: calls.signal, pageParam: cursor })
        if (started !== generation) {
          throw aborted()
        }
        if (threadRefusal(current.thread, since)) {
          return
        }
        if (isSomeoneElse(current.thread, extra.viewer.author)) {
          clear()
          return loadComments(threadId, null)
        }
        const latest = cache.getQueryData<typeof current>(key)
        if (latest && latest.cursor === cursor) {
          const known = new Set(latest.comments.map((row) => row.id))
          // This page adds replies without refreshing the thread itself.
          cache.setQueryData(
            key,
            {
              ...latest,
              cursor: extra.cursor,
              comments: [...latest.comments, ...extra.comments.filter((row) => !known.has(row.id))],
              users: { ...latest.users, ...extra.users }
            },
            { updatedAt: cache.getQueryState(key)?.dataUpdatedAt }
          )
        }
        return
      }
      if (cache.getQueryState(key)?.fetchStatus === "fetching" && revision > 0) {
        void cache.cancelQueries({ queryKey: key, exact: true })
      }
      const page = await reload(client, detail, target)
      const thread = reviveThread<Thread>(page.thread)
      const denied = threadRefusal(thread, since)
      if (denied) {
        deny(key, denied)
        return
      }
      if (isSomeoneElse(thread, page.viewer.author)) {
        clear()
        return loadComments(threadId, null)
      }
      showedTo(thread, page.viewer, [threadId], threadId)
      if (guestName) {
        update(named)
      }
    } catch (error) {
      if (started !== generation) {
        throw aborted()
      }
      if (!cache.getQueryState(key)?.error && revision !== since) {
        return
      }
      if (cursor && current && error instanceof Error && !refusalStatus(error)) {
        const entry = cache.getQueryCache().find({ queryKey: key })
        if (entry?.state.data === current && entry.state.fetchStatus === "idle") {
          entry.setState({ error, status: "error" })
        }
      }
      refuse(error as Error, undefined, threadId)
      deny(key, error as Error)
      throw error
    }
  }

  async function setStatus(
    action: "resolveThread" | "reopenThread",
    input: ThreadTarget & ShownAuthor,
    status: "open" | "resolved"
  ) {
    const thread = existing(input.threadId)
    const isResolved = status === "resolved"
    const changed = {
      ...thread,
      status,
      resolvedAt: isResolved ? new Date() : null,
      resolvedBy: isResolved ? thread.resolvedBy : null,
      resolvedByType: isResolved ? (writerOf(input, thread.id, thread)?.type ?? "user") : null
    } as Thread
    return confirmThread(action, input, {}, changed)
  }

  /** Sends a write to a thread with the fields it changes, and shows what the thread becomes until it's saved. */
  async function confirmThread(action: string, input: ShownAuthor, fields: object, changed: Thread): Promise<Thread> {
    const author = writerOf(input, changed.id, changed)
    const output = await write<{ thread: unknown }>(
      changed,
      () => run(action, { author, threadId: changed.id, ...fields }),
      (state) => {
        const previous = state.threads[changed.id]
        let next = putThread(state, changed)
        if (previous && previous.status !== changed.status) {
          next = countChange(next, changed, 0, changed.status === "open" ? 1 : -1)
        }
        return placeThread(next, changed, {})
      },
      [changed.id],
      (state, result) => putThread(state, reviveThread(result.thread))
    )
    return reviveThread<Thread>(output.thread)
  }
}
