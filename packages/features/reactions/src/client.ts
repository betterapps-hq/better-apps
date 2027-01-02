import { onFeatureReset, forget, project, reload, queryClientFor, type InfiniteData } from "@better-apps/query"
import type { BetterApp, UserProfile } from "better-apps"
import { BetterAppsClientError, type BetterAppsClient, type CallOptions, type Serialized } from "better-apps/client"
import { normalizeEmoji } from "./emoji"
import type {
  ClientReactionEvent,
  ReactionSettings,
  ReactionSummary,
  ReactorPage,
  ReactResult,
  RemovalStep,
  UnreactResult
} from "./feature"
import type { ReactionFilter, ReactionsOptions, ReactionsTypes, ReactionTarget, TypesOf } from "./options"
import { createReactionsRepository } from "./query"
import { duringRead } from "./summary"

export { normalizeEmoji } from "./emoji"
export type {
  ClientReactionChange,
  ClientReactionEvent,
  ClientRecordChange,
  ReactionSettings,
  ReactionSummary,
  ReactorPage,
  ReactResult,
  UnreactResult,
  UserReaction
} from "./feature"
export type {
  ReactionFilter,
  ReactionsOptions,
  ReactionsTypes,
  ReactionTarget,
  ReactorVisibility,
  TypesOf
} from "./options"

type ReactionsFeatureOf<App> =
  App extends BetterApp<infer Features> ? Extract<Features[number], { id: "reactions" }> : never

/** The reactions types of an app, from `typeof app`. */
export type AppReactionsTypes<App> =
  ReactionsFeatureOf<App> extends { options: infer Options extends ReactionsOptions }
    ? TypesOf<Options>
    : ReactionsTypes

/** Which record reactions are on. */
export interface Subject<SubjectType extends string = string> {
  subjectType: SubjectType
  subjectId: string
}

/** Where a load stands. `error` holds the client error when it failed. */
export type LoadState = "idle" | "loading" | "ready" | "error"

/** A record's reactions, in the order to show them, with this tab's changes the server hasn't confirmed yet. */
export interface SubjectReactions {
  reactions: ReactionSummary[]
  state: LoadState
  error: Error | null
  /** The emoji whose toggles here are still waiting for the server. */
  pending: readonly string[]
}

/** The people who reacted with one emoji, first reaction first. */
export interface Reactors {
  userIds: string[]
  cursor: string | null
  state: LoadState
  error: Error | null
  /**
   * Whether the record's reactions changed since the list loaded. The list still shows until it loads again, as
   * `useReactors` does, so a tooltip that's open doesn't blank out.
   */
  stale: boolean
}

/** Everything the store holds. */
export interface ReactionsState {
  subjects: Readonly<Record<string, SubjectReactions>>
  reactors: Readonly<Record<string, Reactors>>
  /** Names and avatars by user id, from `loadReactors`. */
  users: Readonly<Record<string, UserProfile>>
  /** How reactions work on each record loaded with `loadSettings`, keyed by `subjectKey`. */
  settings: Readonly<Record<string, ReactionSettings>>
}

/** A store snapshot as JSON carries it, for server rendering. */
export type DehydratedReactions = Serialized<ReactionsState>

/** Keys a record's reactions. */
export function subjectKey(subjectType: string, subjectId: string): string {
  return JSON.stringify([subjectType, subjectId])
}

/** Keys one emoji on one record, for its reactors. */
export function reactionKey(subjectType: string, subjectId: string, emoji: string): string {
  return JSON.stringify([subjectType, subjectId, emoji])
}

const nothing: readonly string[] = []

const remembered = 1000

/**
 * Adds or removes one person's reaction from a record's list. A new emoji goes last and an emoji nobody uses any more
 * leaves, so chips never jump around while people click them.
 */
function change(reactions: readonly ReactionSummary[], emoji: string, delta: 1 | -1, mine: boolean) {
  const index = reactions.findIndex((reaction) => reaction.emoji === emoji)
  const current = reactions[index]
  if (!current) {
    return delta === 1 ? [...reactions, { emoji, count: 1, reacted: mine }] : [...reactions]
  }
  const count = current.count + delta
  if (count <= 0) {
    return reactions.filter((_, position) => position !== index)
  }
  const reacted = mine ? delta === 1 : current.reacted
  return reactions.map((reaction, position) => (position === index ? { emoji, count, reacted } : reaction))
}

/**
 * Sets whether the viewer reacted with an emoji, counting them in or out only when that changes it. Applying the same
 * change of the viewer's twice, such as from a live event and then the server's answer, counts it once.
 */
function setMine(reactions: readonly ReactionSummary[], emoji: string, reacted: boolean): readonly ReactionSummary[] {
  const current = reactions.find((reaction) => reaction.emoji === emoji)
  return (current?.reacted ?? false) === reacted ? reactions : change(reactions, emoji, reacted ? 1 : -1, true)
}

type Fix = (reactions: readonly ReactionSummary[]) => readonly ReactionSummary[]

/** One of this tab's writes the server hasn't answered yet. */
interface Write {
  emoji: string
  reacted: boolean
  /** Whether it takes the place of the viewer's other reactions, when each person has one. */
  replaces: boolean
}

/** Shows one of the viewer's writes on a record's reactions. */
function applyWrite(reactions: readonly ReactionSummary[], write: Write): readonly ReactionSummary[] {
  const cleared = write.replaces
    ? reactions.reduce(
        (shown, reaction) =>
          reaction.reacted && reaction.emoji !== write.emoji ? setMine(shown, reaction.emoji, false) : shown,
        reactions
      )
    : reactions
  return setMine(cleared, write.emoji, write.reacted)
}

/** The reactions client: a store plus the actions that fill it. */
export type ReactionsClient<Types extends ReactionsTypes = ReactionsTypes> = ReturnType<
  typeof createReactionsClientFor<Types>
>

const clients = new WeakMap<object, ReactionsClient>()

/**
 * Creates the reactions store for a Better Apps client. Pass `typeof app` as the client's type to get the app's
 * subject types and emoji. Each Better Apps client has one store, so calling this again with the same client, as
 * `useReactions` does, returns the store already made.
 *
 * The store holds what the signed-in person could see. When someone else signs in without a page load, call `reset()`
 * or create a new Better Apps client.
 */
export function createReactionsClient<App = BetterApp>(client: BetterAppsClient<App>) {
  let reactions = clients.get(queryClientFor(client))
  if (!reactions) {
    reactions = createReactionsClientFor(client, (client as BetterAppsClient).$call)
    clients.set(queryClientFor(client), reactions)
  }
  return reactions as unknown as ReactionsClient<AppReactionsTypes<App>>
}

function createReactionsClientFor<Types extends ReactionsTypes>(
  client: object,
  call: (feature: string, action: string, input: unknown, options: CallOptions) => Promise<unknown>
) {
  const cache = queryClientFor(client)
  const { listReactions, reactionSettings, listReactors } = createReactionsRepository().endpoints
  let calls = new AbortController()
  let generation = 0
  const chains = new Map<string, Promise<unknown>>()
  const writes = new Map<string, Write[]>()
  const applied: string[] = []
  const asked = new Set<string>()
  const resetListeners = new Set<() => void>()
  const subject = (key: string) => {
    const [subjectType, subjectId] = JSON.parse(key) as [string, string]
    return { subjectType, subjectId }
  }
  const confirmed = (key: string) =>
    cache.getQueryData<ReactionSummary[] | null>(listReactions.key(subject(key))) ?? undefined
  const { snapshot: store, notify } = project<ReactionsState>(client, "reactions", (entries) => {
    const settings: Record<string, ReactionSettings> = {}
    const subjects: Record<string, SubjectReactions> = {}
    const reactors: Record<string, Reactors> = {}
    const users: Record<string, UserProfile> = {}
    for (const {
      queryKey: [, action, input],
      state
    } of entries) {
      const { subjectType, subjectId, emoji } = input as ReactionTarget
      const key = subjectKey(subjectType, subjectId)
      if (state.status === "pending" && state.fetchStatus === "idle") {
        continue
      }
      if (action === "getSettings" && state.data) {
        settings[key] = state.data as ReactionSettings
      }
      const progress = state.fetchStatus === "fetching" ? "loading" : "ready"
      const initial = state.error ? "error" : "loading"
      if (action === "listReactors") {
        const pages = (state.data as InfiniteData<ReactorPage> | undefined)?.pages ?? []
        for (const page of pages) {
          Object.assign(users, page.users)
        }
        reactors[reactionKey(subjectType, subjectId, emoji)] = {
          userIds: [...new Set(pages.flatMap((page) => page.userIds))],
          cursor: pages.at(-1)?.cursor ?? null,
          state: state.error ? "error" : progress,
          error: state.error,
          stale: !state.error && state.isInvalidated
        }
      }
      if (action === "listReactions") {
        const pending = writes.get(key) ?? []
        const base = (state.data ?? []) as ReactionSummary[]
        const reactions = [...pending.reduce(applyWrite, base)]
        subjects[key] = {
          reactions,
          pending: pending.length ? [...new Set(pending.map((w) => w.emoji))] : nothing,
          state: state.data !== undefined ? "ready" : initial,
          error: state.error
        }
      }
    }
    for (const [key, record] of Object.entries(subjects)) {
      const { subjectType } = subject(key)
      const options =
        settings[key] ??
        Object.entries(settings).find(
          ([id, value]) => subject(id).subjectType === subjectType && !value.emojisByOrg
        )?.[1]
      if (options?.emojis) {
        const order = new Map(options.emojis.map((emoji, i) => [emoji, i]))
        record.reactions.sort((a, b) => (order.get(a.emoji) ?? Infinity) - (order.get(b.emoji) ?? Infinity))
      }
    }
    return { subjects, settings, reactors, users }
  })

  function confirm(key: string, change: Fix, replay: Fix | null = change) {
    duringRead(client, key, replay)
    const base = confirmed(key)
    if (base) {
      cache.setQueryData(listReactions.key(subject(key)), change(base))
    }
  }

  function forgetReactors(record: string) {
    const queryKey = ["reactions", "listReactors", subject(record)]
    void cache.cancelQueries({ queryKey })
    void cache.invalidateQueries({ queryKey })
  }
  const reactedWith = (target: ReactionTarget) =>
    store
      .getSnapshot()
      .subjects[subjectKey(target.subjectType, target.subjectId)]?.reactions.some(
        (reaction) => reaction.emoji === target.emoji && reaction.reacted
      ) === true

  function serial<Output>(key: string, task: () => Promise<Output>): Promise<Output> {
    const previous = chains.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(task)
    chains.set(key, next)
    const forget = () => {
      if (chains.get(key) === next) {
        chains.delete(key)
      }
    }
    next.then(forget, forget)
    return next
  }

  async function write<Output>(action: "react" | "unreact", asked: ReactionTarget): Promise<Output> {
    // The server stores one spelling of each emoji, so the store uses it too.
    const target = { ...asked, emoji: normalizeEmoji(asked.emoji) }
    const reacted = action === "react"
    const record = subjectKey(target.subjectType, target.subjectId)
    const started = generation
    const current = () => started === generation
    const settings = store.getSnapshot().settings
    const rules =
      settings[record] ?? Object.entries(settings).find(([id]) => subject(id).subjectType === target.subjectType)?.[1]
    const replaces = reacted && rules?.maxPerUser === 1
    const pending: Write = { emoji: target.emoji, reacted, replaces }
    writes.set(record, [...(writes.get(record) ?? []), pending])
    notify()
    // The signal is taken now, so a write still waiting its turn when reset() runs never goes out as the next person.
    const { signal } = calls
    let output: Output
    try {
      output = await serial(record, async () => (await call("reactions", action, target, { signal })) as Output)
    } finally {
      if (current()) {
        const left = (writes.get(record) ?? []).filter((write) => write !== pending)
        if (left.length > 0) {
          writes.set(record, left)
        } else {
          writes.delete(record)
        }
        // A refused write just stops showing, so toggles made meanwhile keep theirs.
        notify()
      }
    }
    if (!current()) {
      return output
    }
    // Whatever the server already had, such as from another tab, the viewer now has this reaction or doesn't, and
    // `setMine` counts it once however many answers and live events say so.
    const { replaced = [] } = output as { replaced?: { emoji: string }[] }
    // When each person has one, the viewer's others are gone too, even ones the server didn't replace now because another
    // tab already had, which this tab may still show.
    confirm(record, (reactions) => applyWrite(reactions, pending))
    for (const gone of replaced) {
      confirm(record, (reactions) => setMine(reactions, gone.emoji, false))
    }
    forgetReactors(record)

    return output
  }

  function clear() {
    forget(client, "reactions")
  }
  onFeatureReset(client, "reactions", () => {
    generation++
    calls.abort()
    calls = new AbortController()
    applied.length = 0
    chains.clear()
    writes.clear()
    asked.clear()
    notify()
    for (const listener of resetListeners) {
      listener()
    }
  })
  const loadSettings = (target: Subject): Promise<ReactionSettings> => reload(client, reactionSettings, target)
  function primeSettings(subjectType: string, subjectId: string) {
    if (asked.has(subjectType)) {
      return
    }
    asked.add(subjectType)
    void reactionSettings.run(client, { subjectType, subjectId }).catch(() => asked.delete(subjectType))
  }
  async function load(subjectType: string, ids: readonly string[]) {
    const loading = [...new Set(ids)].map((subjectId) => reload(client, listReactions, { subjectType, subjectId }))
    if (ids[0] !== undefined) {
      queueMicrotask(() => {
        if (
          loading.length &&
          cache.getQueryState(listReactions.key({ subjectType, subjectId: ids[0]! }))?.fetchStatus === "fetching"
        ) {
          primeSettings(subjectType, ids[0]!)
        }
      })
    }
    await Promise.all(loading)
  }
  function refresh(subjectType: string, subjectId: string) {
    void load(subjectType, [subjectId]).catch(() => undefined)
  }
  async function loadReactorsPage(asked: ReactionTarget, more: boolean) {
    const target = { ...asked, emoji: normalizeEmoji(asked.emoji) }
    const config = listReactors.options(client, target)
    try {
      if (more) {
        await listReactors.more(client, target)
      } else {
        await cache.infiniteQuery({ ...config, staleTime: 0, pages: 1 })
      }
    } catch (error) {
      if (cache.getQueryState(config.queryKey)?.error || !cache.getQueryState(config.queryKey)?.isInvalidated) {
        throw error
      }
    }
  }
  /** Asks the server to remove a page of the reactions a filter picks out, with the call for just those. */
  async function removePage(filter: ReactionFilter, signal: AbortSignal): Promise<RemovalStep> {
    const { subjectType, subjectId, emoji, userId } = filter
    const remove = (action: string, input: object) =>
      call("reactions", action, { subjectType, subjectId, ...input }, { signal }) as Promise<RemovalStep>
    if (emoji !== undefined && userId !== undefined) {
      return remove("removeReaction", { emoji, userId })
    }
    if (emoji !== undefined) {
      return remove("removeEmojiReactions", { emoji })
    }
    if (userId !== undefined) {
      return remove("removeUserReactions", { userId })
    }
    return remove("removeReactions", {})
  }

  return {
    store,
    primeSettings,

    /**
     * Loads many records' reactions. Loads asked for in the same tick share calls of up to 50 records, and records
     * already loaded load again.
     */
    load: (subjectType: Types["subjectType"], subjectIds: readonly string[]): Promise<void> =>
      load(subjectType, subjectIds),

    /**
     * Loads how reactions work on a record: its allowed emoji, which can differ by organization, and its limits. The
     * first load of each subject type does this for one of its records.
     */
    loadSettings: (subject: Subject<Types["subjectType"]>) => loadSettings(subject),

    /** Loads the first page of the people who reacted with one emoji, with their names and avatars. */
    loadReactors: (target: ReactionTarget<Types>) => loadReactorsPage(target, false),

    loadMoreReactors: (target: ReactionTarget<Types>) => loadReactorsPage(target, true),

    /** Reacts with an emoji. It shows at once, and is rolled back if the server refuses it. */
    react: (target: ReactionTarget<Types>) => write<ReactResult>("react", target),

    /** Removes the signed-in person's reaction with an emoji. */
    unreact: (target: ReactionTarget<Types>) => write<UnreactResult>("unreact", target),

    /** Reacts, or removes the reaction when the signed-in person has already reacted with that emoji. */
    toggle(target: ReactionTarget<Types>): Promise<ReactResult | UnreactResult> {
      const normalized = { ...target, emoji: normalizeEmoji(target.emoji) }
      return reactedWith(normalized)
        ? write<UnreactResult>("unreact", normalized)
        : write<ReactResult>("react", normalized)
    },

    /**
     * Removes reactions on a record, for people the app lets moderate: all of them, or one emoji's, one person's, or
     * both, calling the server a page at a time until it's done. The record and its lists of reactors load again
     * afterward, since live events may arrive before or after the answer, even when a page fails and the pages before it
     * stay removed. A `reset()` meanwhile stops it, and it rejects with `ABORTED`.
     */
    async removeReactions(filter: ReactionFilter<Types>): Promise<{ removed: number }> {
      // Taken now, so no page goes out after reset() as the next person.
      const { signal } = calls
      const started = generation
      const output = { removed: 0 }
      try {
        for (let done = false; !done;) {
          const step = await removePage(filter, signal)
          if (started !== generation) {
            throw new BetterAppsClientError("ABORTED", "The call was cancelled.", { status: 0 })
          }
          output.removed += step.removed
          // A page that removed nothing can't leave more behind, so a server that says otherwise isn't asked forever.
          done = step.done || step.removed === 0
        }
      } finally {
        if (output.removed > 0 && started === generation) {
          const record = subjectKey(filter.subjectType, filter.subjectId)
          forgetReactors(record)
          await load(filter.subjectType, [filter.subjectId]).catch(() => undefined)
        }
      }
      return output
    },

    /**
     * Applies a live update from `toClientEvent`. Events it has already applied are ignored, and so are the viewer's
     * own changes the store already shows, such as one made in this tab.
     */
    applyEvent(event: ClientReactionEvent | Serialized<ClientReactionEvent>) {
      if (applied.includes(event.id)) {
        return
      }

      applied.push(event.id)
      applied.splice(0, Math.max(0, applied.length - remembered))
      const key = subjectKey(event.subjectType, event.subjectId)
      if (event.type === "subject.changed") {
        // Many reactions changed at once, so a loaded record loads again, and its lists of reactors start over. A load
        // under way may have gone out before the change, so its answer can't be kept.
        duringRead(client, key, null)
        forgetReactors(key)
        if (confirmed(key)) {
          refresh(event.subjectType, event.subjectId)
        }
        return
      }
      const added = event.type === "reaction.added"
      // The viewer's own changes are set rather than counted, so one this tab already applied counts once. Someone
      // else's shows at once, and the record loads again to match the server.
      const base = confirmed(key)
      const before = base?.find((reaction) => reaction.emoji === event.emoji)?.count ?? 0
      // An own change the store doesn't have yet, such as from another tab, or a late event for one this tab has since
      // taken back. It shows at once either way, and the record loads again to learn which.
      const surprising =
        event.mine &&
        base !== undefined &&
        (base.find((reaction) => reaction.emoji === event.emoji)?.reacted ?? false) !== added &&
        !(writes.get(key) ?? []).some((write) => write.emoji === event.emoji && write.reacted === added)
      // Someone else's change loads the record again unless it moves the count from what the store had to just what the
      // event says, which saves a load in the usual case. Events that arrive out of order, such as a removal before its
      // add, don't.
      const stale = event.mine ? surprising : base !== undefined && event.count !== before + (added ? 1 : -1)
      if (event.mine) {
        confirm(key, (reactions) => setMine(reactions, event.emoji, added))
      } else {
        // Someone else's change is counted now. A load under way may or may not have it, so its answer can't be kept,
        // and the record loads again once it lands.
        confirm(key, (reactions) => change(reactions, event.emoji, added ? 1 : -1, false), null)
      }
      forgetReactors(key)
      if (stale) {
        refresh(event.subjectType, event.subjectId)
      }
    },

    /** The store's state as JSON can carry it, to send a server render's loads to the browser. */
    dehydrate(): DehydratedReactions {
      const state = store.getSnapshot()
      const ready = <Value extends { state: LoadState }>(record: Readonly<Record<string, Value>>) =>
        Object.fromEntries(Object.entries(record).filter(([, value]) => value.state === "ready"))
      // A server render has no writes going, but what's sent is what the server confirmed either way.
      const subjects = Object.fromEntries(
        Object.entries(ready(state.subjects)).map(([key, value]) => [
          key,
          { ...value, reactions: confirmed(key) ?? value.reactions, pending: [] }
        ])
      )
      const json = JSON.stringify({ ...state, subjects, reactors: ready(state.reactors) })
      return JSON.parse(json) as DehydratedReactions
    },

    /** Merges a snapshot from `dehydrate`, such as one a server render loaded. */

    hydrate(snapshot: DehydratedReactions) {
      for (const [key, record] of Object.entries(snapshot.subjects)) {
        cache.setQueryData(listReactions.key(subject(key)), record.reactions)
      }
      for (const [key, settings] of Object.entries(snapshot.settings)) {
        const target = subject(key)
        asked.add(target.subjectType)
        cache.setQueryData(reactionSettings.key(target), settings)
      }
      for (const [key, record] of Object.entries(snapshot.reactors)) {
        const [subjectType, subjectId, emoji] = JSON.parse(key) as [string, string, string]
        const users = Object.fromEntries(record.userIds.map((id) => [id, snapshot.users[id]]))
        cache.setQueryData(listReactors.key({ subjectType, subjectId, emoji }), {
          pages: [{ userIds: record.userIds, cursor: record.cursor, users }],
          pageParams: [null]
        })
      }
    },
    /**
     * Empties the store, such as when the signed-in person changes without a page load. Calls still under way are
     * cancelled and reject with an `ABORTED` error.
     */
    reset() {
      clear()
    },

    /** Calls `listener` after each `reset()`. Returns a function that stops it. */
    onReset(listener: () => void) {
      resetListeners.add(listener)
      return () => {
        resetListeners.delete(listener)
      }
    }
  }
}
