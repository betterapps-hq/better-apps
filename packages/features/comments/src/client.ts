// The framework-free browser half of comments: a store of threads and comments that any framework binds to, with
// optimistic writes under client-generated ids and live updates through `applyEvent`. It imports no server code.
import type { Author, BetterApp, IdentityUser } from "better-apps"
import { createStore, type BetterAppsClient, type CallOptions, type Serialized, type Store } from "better-apps/client"
import type { Viewer } from "./authors.js"
import type {
  CountThreadsInput,
  GetThreadInput,
  ListThreadsInput,
  SuggestMentionsInput,
  ThreadCounts
} from "./feature.js"
import { textFormat } from "./formats.js"
import type {
  CommentTarget,
  CommentsOptions,
  CommentsTypes,
  CreateThreadInput,
  EditCommentInput,
  ReplyInput,
  ShownAuthor,
  ThreadTarget,
  TypesOf,
  UpdateAnchorInput,
  UpdateThreadInput
} from "./options.js"
import type { ClientEvent } from "./reads.js"
import type { Comment, CommentThread } from "./schema.js"
import type { ShownComment } from "./shown.js"
import { ulid } from "./ulid.js"

export type { Viewer } from "./authors.js"
export { textFormat } from "./formats.js"
export type { ShownComment } from "./shown.js"
export { isUlid, ulid } from "./ulid.js"

type CommentsFeatureOf<App> =
  App extends BetterApp<infer Features> ? Extract<Features[number], { id: "comments" }> : never

/** The comments types of an app, from `typeof app`. */
export type AppCommentsTypes<App> =
  CommentsFeatureOf<App> extends { options: infer Options extends CommentsOptions } ? TypesOf<Options> : CommentsTypes

/** A thread as an app's hooks and store have it, with the fields that the app added. */
export type ThreadOf<Types extends CommentsTypes = CommentsTypes> = CommentThread & Types["threadFields"]

/** A comment as an app's hooks and store have it, with the fields that the app added. */
export type CommentOf<Types extends CommentsTypes = CommentsTypes> = ShownComment<Comment & Types["commentFields"]>

/** Which record a list of threads is about. */
export interface Subject<SubjectType extends string = string> {
  subjectType: SubjectType
  subjectId: string
}

/** How a list of threads is filtered and ordered. */
export interface ListOptions {
  status?: "open" | "resolved" | undefined
  order?: "activity" | "created" | undefined
}

/** Where a load stands. `error` holds the client error when it failed. */
export type LoadState = "idle" | "loading" | "ready" | "error"

/** A loaded list of a subject's threads, as ids into `threads`. */
export interface ThreadList {
  subjectType: string
  subjectId: string
  status: "open" | "resolved" | null
  order: "activity" | "created"
  ids: string[]
  cursor: string | null
  state: LoadState
  error: Error | null
  /** Who read it, and what they may do on the record. `null` until it loads. */
  viewer: Viewer | null
}

/** A thread's loaded comments, oldest first, as ids into `comments`. */
export interface ThreadComments {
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
export interface CommentsState<Thread = CommentThread, Message = Comment> {
  threads: Readonly<Record<string, Thread>>
  comments: Readonly<Record<string, ShownComment<Message>>>
  threadComments: Readonly<Record<string, ThreadComments>>
  lists: Readonly<Record<string, ThreadList>>
  counts: Readonly<Record<string, ThreadCounts & { state: LoadState }>>
  /** Names and avatars by user id, from reads. */
  users: Readonly<Record<string, IdentityUser>>
  /** Ids of threads and comments written here and not yet confirmed by the server. */
  pending: Readonly<Record<string, true>>
}

/** A store snapshot as JSON carries it, for server rendering. */
export type DehydratedComments = Serialized<CommentsState>

/** Keys a list by its subject and options. */
export function listKey(subject: Subject, options: ListOptions = {}): string {
  return JSON.stringify([subject.subjectType, subject.subjectId, options.status ?? null, options.order ?? "activity"])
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
 * types, anchors, formats and additional fields. Each Better Apps client has one store, so calling this again with the
 * same client, as `useComments` does, returns the store already made, with whatever a server render hydrated into it.
 *
 * The store holds what one person could see. When someone else signs in without a page load, call `reset()` or create a
 * new Better Apps client, so they never see the previous person's threads. A read that shows someone else, such as after
 * a session ended in another tab, empties the store by itself. Every write says who its page showed it would belong to,
 * so the server refuses one typed by someone who's gone.
 */
export function createCommentsClient<App = BetterApp>(client: BetterAppsClient<App>) {
  let comments = clients.get(client)
  if (!comments) {
    comments = createCommentsClientFor((client as BetterAppsClient).$call)
    clients.set(client, comments)
  }
  return comments as unknown as CommentsClient<AppCommentsTypes<App>>
}

function createCommentsClientFor<Types extends CommentsTypes>(
  call: (feature: string, action: string, input: unknown, options: CallOptions) => Promise<unknown>
) {
  type Thread = ThreadOf<Types>
  type Message = CommentOf<Types>
  type State = CommentsState<Thread, Comment & Types["commentFields"]>
  const store: Store<State> = createStore(empty as State)
  // reset() cancels calls still under way, so one waiting on its headers never goes out as the next person.
  let calls = new AbortController()
  const run = (action: string, input: unknown) => call("comments", action, input, { signal: calls.signal })
  const applied: string[] = []
  const resetListeners = new Set<() => void>()
  const update = (change: (state: State) => State) => store.setState(change)
  // reset() starts a new generation. Answers to requests made before it belong to the previous person, so an
  // operation applies its changes only while its generation is current.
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

  const clear = () => {
    generation += 1
    calls.abort()
    calls = new AbortController()
    applied.length = 0
    readers.clear()
    guestName = ""
    store.setState(() => empty as State)
    for (const listener of Array.from(resetListeners)) {
      listener()
    }
  }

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

  const mergeUsers = (state: State, users: Record<string, IdentityUser> | undefined): State =>
    users && Object.keys(users).length > 0 ? { ...state, users: { ...state.users, ...users } } : state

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
      const toTop = change.isNew === true || (change.bump === true && list.order === "activity")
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

  const removeThread = (state: State, threadId: string): State => {
    const thread = state.threads[threadId]
    const commentIds = state.threadComments[threadId]?.ids ?? []
    let next: State = {
      ...state,
      threads: without(state.threads, threadId),
      comments: without(state.comments, ...commentIds),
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

  /** Applies a change now and returns a function that undoes it, for when the server refuses the write. */
  const optimistic = (change: (state: State) => State, ids: readonly string[]) => {
    const before = store.getSnapshot()
    const apply = scoped()
    apply((state) => {
      const next = change(state)
      return { ...next, pending: { ...next.pending, ...Object.fromEntries(ids.map((id) => [id, true as const])) } }
    })
    const settle = () => apply((state) => ({ ...state, pending: without(state.pending, ...ids) }))
    const undo = () =>
      apply((state) =>
        named({
          ...before,
          // Keep what was loaded meanwhile; only the optimistic change is rolled back.
          users: state.users,
          pending: without(state.pending, ...ids)
        })
      )
    return { settle, undo }
  }

  async function write<Output>(
    action: string,
    input: unknown,
    change: (state: State) => State,
    ids: readonly string[],
    confirm: (state: State, output: Output) => State
  ): Promise<Output> {
    const apply = scoped()
    const { settle, undo } = optimistic(change, ids)
    let output: Output
    try {
      output = (await run(action, input)) as Output
    } catch (error) {
      undo()
      throw error
    }
    apply((state) => confirm(state, output))
    settle()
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

    /** Loads open and total counts for many subjects, 50 per call. */
    async loadCounts(subjectType: Types["subjectType"], subjectIds: readonly string[]) {
      const apply = scoped()
      const unique = [...new Set(subjectIds)]
      const pages: string[][] = []
      for (let start = 0; start < unique.length; start += 50) {
        pages.push(unique.slice(start, start + 50))
      }
      // Counts not loaded yet are marked as loading, so a reset meanwhile shows they're missing again.
      const placeholders = (state: CommentsState["counts"], loadState: LoadState) =>
        Object.fromEntries(
          unique.flatMap((subjectId) => {
            const key = countKey(subjectType, subjectId)
            const current = state[key]
            return current?.state === "ready" ? [] : [[key, { open: 0, total: 0, state: loadState }] as const]
          })
        )
      apply((state) => ({ ...state, counts: { ...state.counts, ...placeholders(state.counts, "loading") } }))
      try {
        await Promise.all(
          pages.map(async (page) => {
            const input: CountThreadsInput = { subjectType, subjectIds: page }
            const counts = (await run("countThreads", input)) as Record<string, ThreadCounts>
            apply((state) => ({
              ...state,
              counts: {
                ...state.counts,
                ...Object.fromEntries(
                  page.map((subjectId) => [
                    countKey(subjectType, subjectId),
                    { ...(counts[subjectId] ?? { open: 0, total: 0 }), state: "ready" as const }
                  ])
                )
              }
            }))
          })
        )
      } catch (error) {
        apply((state) => ({ ...state, counts: { ...state.counts, ...placeholders(state.counts, "error") } }))
        throw error
      }
    },

    /** Starts a thread. It shows at once under its final id, and is rolled back if the server refuses it. */
    async createThread({ guestName: typed, ...input }: CreateThreadInput<Types> & ShownAuthor & GuestName) {
      const id = input.id ?? ulid()
      const author = writerOf(input, undefined, input, typed)
      shown.set(id, author ?? null)
      const commentId = input.commentId ?? ulid()
      const now = new Date()
      const anchor = input.anchor ?? null
      const thread = {
        id,
        orgId: "",
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        visibility: input.visibility ?? "default",
        anchorKind: anchor?.kind ?? null,
        anchor: anchor?.value ?? null,
        anchorVersion: anchor?.version ?? null,
        status: "open",
        resolvedAt: null,
        resolvedBy: null,
        resolvedByType: null,
        createdBy: "",
        createdByType: author?.type ?? "user",
        createdAt: now,
        lastActivityAt: now,
        commentCount: 1,
        metadata: input.metadata ?? null,
        ...input.fields
      } as Thread
      const comment = draftComment(commentId, thread, input, now, input.commentFields, author)
      const output = await write<{ thread: unknown; comment: unknown; droppedMentions: string[] }>(
        "createThread",
        { ...input, id, commentId, author },
        (state) => {
          let next = putComment(putThread(state, thread), comment, false)
          next = {
            ...next,
            threadComments: {
              ...next.threadComments,
              [id]: { ids: [commentId], cursor: null, state: "ready", error: null, viewer: viewerOn(state, input) }
            }
          }
          return countChange(placeThread(next, thread, { isNew: true }), thread, 1, 1)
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
    async reply({ guestName: typed, ...input }: ReplyInput<Types> & ShownAuthor & GuestName) {
      const { threadId } = input
      // A thread the store emptied by itself is still sent to, so the server says why whoever typed this can't post it.
      const thread = shown.has(threadId) ? store.getSnapshot().threads[threadId] : existing(threadId)
      const id = input.id ?? ulid()
      const now = new Date()
      const author = writerOf(input, threadId, thread, typed)
      const output = await write<{ thread: unknown; comment: unknown; droppedMentions: string[] }>(
        "reply",
        { ...input, id, author },
        (state) => {
          if (!thread) {
            return state
          }
          const comment = draftComment(id, thread, input, now, input.fields, author)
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

    async editComment(input: EditCommentInput<Types> & ShownAuthor) {
      const { comment, author } = writtenBy(input)
      const format = input.format ?? "text"
      const edited = comment && {
        ...comment,
        format,
        body: input.body,
        bodyText: format === "text" ? textFormat.toText(String(input.body)) : comment.bodyText,
        editedAt: new Date()
      }
      const output = await write<{ comment: unknown; droppedMentions: string[] }>(
        "editComment",
        { ...input, author },
        (state) => (edited ? putComment(state, edited, false) : state),
        [input.commentId],
        (state, result) => putComment(state, reviveComment(result.comment), false)
      )
      return { comment: reviveComment<Message>(output.comment), droppedMentions: output.droppedMentions }
    },

    async deleteComment(input: CommentTarget & ShownAuthor) {
      const { comment, thread, author } = writtenBy(input)
      const output = await write<{ comment: unknown; threadDeleted: boolean }>(
        "deleteComment",
        { ...input, author },
        (state) => {
          if (!comment || !thread || comment.deletedAt) {
            return state
          }
          const deleted = { ...comment, body: null, bodyText: "", deletedAt: new Date() }
          return putThread(putComment(state, deleted, false), { ...thread, commentCount: thread.commentCount - 1 })
        },
        [input.commentId],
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
      const thread = existing(input.threadId)
      const changed = {
        ...thread,
        ...input.fields,
        ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
        ...(input.visibility === undefined ? {} : { visibility: input.visibility })
      } as Thread
      return confirmThread("updateThread", input, changed)
    },

    async updateAnchor(input: UpdateAnchorInput<Types> & ShownAuthor) {
      const thread = existing(input.threadId)
      const changed = {
        ...thread,
        anchorKind: input.anchor?.kind ?? null,
        anchor: input.anchor?.value ?? null,
        anchorVersion: input.anchor?.version ?? null
      } as Thread
      return confirmThread("updateAnchor", input, changed)
    },

    async deleteThread(input: ThreadTarget & ShownAuthor) {
      const thread = store.getSnapshot().threads[input.threadId]
      return write<{ threadId: string }>(
        "deleteThread",
        { ...input, author: writerOf(input, input.threadId, thread) },
        (state) => removeThread(state, input.threadId),
        [input.threadId],
        (state) => state
      )
    },

    /**
     * Suggests users to mention in a thread, or on a subject before its thread exists. A search that a `reset()`
     * overtakes suggests nobody, since it ran as the previous person.
     */
    async suggestMentions(input: SuggestMentionsInput<Types["subjectType"]>): Promise<IdentityUser[]> {
      const started = generation
      try {
        const users = (await run("suggestMentions", input)) as IdentityUser[]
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
     * ignored, so an event that arrives before the server's own answer doesn't duplicate a comment.
     */
    applyEvent(event: ClientEvent | Serialized<ClientEvent>) {
      if (applied.includes(event.id)) {
        return
      }
      applied.push(event.id)
      applied.splice(0, Math.max(0, applied.length - remembered))
      const thread = reviveThread<Thread>(event.thread)
      update((state) => {
        if (event.type === "thread.deleted") {
          return removeThread(state, thread.id)
        }
        const known = state.threads[thread.id]
        let next = putThread(state, thread)
        if ("comment" in event) {
          const comment = reviveComment<Message>(event.comment)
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
      shown.clear()
      shownBy.clear()
      clear()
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
        users: { ...state.users, ...(snapshot.users as Record<string, IdentityUser>) },
        pending: state.pending
      })
      // A server render never knows the name a guest typed.
      update((state) => named(merged(state)))
    }
  }

  function draftComment(
    id: string,
    thread: Thread,
    input: { format?: string | undefined; body: unknown },
    now: Date,
    fields: object | undefined,
    author: Author | null | undefined
  ): Message {
    const format = input.format ?? "text"
    return {
      id,
      threadId: thread.id,
      orgId: thread.orgId,
      authorType: author?.type ?? "user",
      authorId: "",
      authorName: author && author.type !== "user" ? author.name : null,
      format,
      body: input.body,
      bodyText: format === "text" ? textFormat.toText(String(input.body)) : "",
      createdAt: now,
      editedAt: null,
      deletedAt: null,
      metadata: null,
      ...fields,
      mine: true
    } as Message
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
    const key = listKey(subject, options)
    const blank: ThreadList = {
      subjectType: subject.subjectType,
      subjectId: subject.subjectId,
      status: options.status ?? null,
      order: options.order ?? "activity",
      ids: [],
      cursor: null,
      state: "loading",
      error: null,
      viewer: null
    }
    const change = (changed: Partial<ThreadList>) => (state: State) => ({
      ...state,
      lists: { ...state.lists, [key]: { ...(state.lists[key] ?? blank), ...changed } }
    })
    const started = generation
    const apply = scoped()
    apply(change({ state: "loading", error: null }))
    let page: { threads: unknown[]; cursor: string | null; users: Record<string, IdentityUser>; viewer: Viewer }
    try {
      const input: ListThreadsInput = { ...subject, ...options, ...(cursor === null ? {} : { cursor }) }
      page = (await run("listThreads", input)) as typeof page
    } catch (error) {
      apply(change({ state: "error", error: error as Error }))
      throw error
    }
    if (started !== generation) {
      return
    }
    if (isSomeoneElse(subject, page.viewer.author)) {
      // Asked again rather than shown at once, so the page renders without a viewer in between and lets go of what the
      // previous person was typing.
      clear()
      return loadPage(subject, options, null)
    }
    const threads = page.threads.map((thread) => reviveThread<Thread>(thread))
    const ids = threads.map((thread) => thread.id)
    showedTo(subject, page.viewer, ids, null)
    update((state) => {
      const listed = cursor === null ? [] : (state.lists[key]?.ids ?? [])
      // Threads that moved up through an event while paging are already listed, so they aren't repeated.
      const merged = [...listed, ...ids.filter((id) => !listed.includes(id))]
      const next = change({
        ids: merged,
        cursor: page.cursor,
        state: "ready",
        error: null,
        viewer: namedViewer(page.viewer)
      })(state)
      return mergeUsers(
        { ...next, threads: { ...next.threads, ...Object.fromEntries(threads.map((thread) => [thread.id, thread])) } },
        page.users
      )
    })
  }

  /** Loads a thread and a page of its comments: the first one, or the one after `cursor`. */
  async function loadComments(threadId: string, cursor: string | null): Promise<void> {
    const blank: ThreadComments = { ids: [], cursor: null, state: "loading", error: null, viewer: null }
    const change = (changed: Partial<ThreadComments>) => (state: State) => ({
      ...state,
      threadComments: {
        ...state.threadComments,
        [threadId]: { ...(state.threadComments[threadId] ?? blank), ...changed }
      }
    })
    const started = generation
    const apply = scoped()
    apply(change({ state: "loading", error: null }))
    let page: {
      thread: unknown
      comments: unknown[]
      cursor: string | null
      users: Record<string, IdentityUser>
      viewer: Viewer
    }
    try {
      const input: GetThreadInput = { threadId, ...(cursor === null ? {} : { cursor }) }
      page = (await run("getThread", input)) as typeof page
    } catch (error) {
      apply(change({ state: "error", error: error as Error }))
      throw error
    }
    if (started !== generation) {
      return
    }
    const thread = reviveThread<Thread>(page.thread)
    if (isSomeoneElse(thread, page.viewer.author)) {
      clear()
      return loadComments(threadId, null)
    }
    showedTo(thread, page.viewer, [threadId], threadId)
    const comments = page.comments.map((comment) => reviveComment<Message>(comment))
    const ids = comments.map((comment) => comment.id)
    update((state) => {
      const loaded = cursor === null ? [] : (state.threadComments[threadId]?.ids ?? [])
      const next = change({
        ids: [...loaded, ...ids.filter((id) => !loaded.includes(id))],
        cursor: page.cursor,
        state: "ready",
        error: null,
        viewer: namedViewer(page.viewer)
      })(putThread(state, thread))
      return mergeUsers(
        {
          ...next,
          comments: { ...next.comments, ...Object.fromEntries(comments.map((comment) => [comment.id, comment])) }
        },
        page.users
      )
    })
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
    return confirmThread(action, input, changed)
  }

  async function confirmThread(action: string, input: ShownAuthor, changed: Thread): Promise<Thread> {
    const previous = store.getSnapshot().threads[changed.id]
    const output = await write<unknown>(
      action,
      { ...input, author: writerOf(input, changed.id, changed) },
      (state) => {
        let next = putThread(state, changed)
        if (previous && previous.status !== changed.status) {
          next = countChange(next, changed, 0, changed.status === "open" ? 1 : -1)
        }
        return placeThread(next, changed, {})
      },
      [changed.id],
      (state, result) => putThread(state, reviveThread(result))
    )
    return reviveThread<Thread>(output)
  }
}
