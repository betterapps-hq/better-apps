// React hooks over the reactions store, with no UI: apps bring their own chips, picker and tooltips.
import { createHooks, type Repository, useBetterApps, useStore, useWriteError } from "@better-apps/react"
import type { BetterApp, UserProfile } from "better-apps"
import type { BetterAppsClient } from "better-apps/client"
import { useCallback, useEffect } from "react"
import {
  createReactionsClient,
  normalizeEmoji,
  reactionKey,
  subjectKey,
  type LoadState,
  type ReactionsClient,
  type ReactionsState,
  type Subject
} from "./client"
import type { ReactionSummary } from "./feature"
import type { ReactionsTypes } from "./options"
import { createReactionsRepository as defineRepository } from "./query"

export type ReactionsRepository<App = BetterApp> = Repository<ReturnType<typeof defineRepository<App>>["endpoints"]>

/** Bind once at module scope with the server app's type to narrow the available inputs. */
export function createReactionsRepository<App = BetterApp>(): ReactionsRepository<App> {
  return createHooks(defineRepository<App>())
}

export const reactionsRepository: ReactionsRepository = /* @__PURE__ */ createReactionsRepository()

export * from "./client"

/**
 * The reactions client for the nearest `BetterAppsProvider`. Each Better Apps client has one, so every hook shares one
 * store. Pass `typeof app` for the app's types.
 */
export function useReactions<App = BetterApp>() {
  return createReactionsClient(useBetterApps<BetterAppsClient<App>>())
}

function useReactionsState<Selected>(select: (state: ReactionsState) => Selected) {
  const reactions = useReactions()
  return useStore(reactions.store as ReactionsClient["store"], select)
}

const none: ReactionSummary[] = []

/** A record's reactions as `useSubjectReactions` returns them. */
export interface SubjectReactionsResult<Emoji extends string> {
  /** In the order to show them. */
  reactions: ReactionSummary[]
  state: LoadState
  error: Error | null
  /** Reacts, or removes the signed-in person's reaction. The change shows at once. */
  toggle(emoji: Emoji): Promise<void>
  /** The error from the most recent toggle on this record, if it failed. */
  writeError: Error | null
  /** Whether a toggle of this emoji is still waiting for the server. */
  isPending(emoji: Emoji): boolean
}

/**
 * A record's reactions, loaded on first use. Records that mount together, such as every comment in a thread, load in
 * one call.
 */
export function useSubjectReactions<Types extends ReactionsTypes = ReactionsTypes>(
  subject: Subject<Types["subjectType"]>
): SubjectReactionsResult<Types["emoji"]> {
  const reactions = useReactions()
  const { subjectType, subjectId } = subject
  const key = subjectKey(subjectType, subjectId)
  const loaded = useReactionsState((state) => state.subjects[key])
  const { run, clear, writeError } = useWriteError(key)
  const loadedState = loaded?.state
  reactionsRepository.useListReactions({ subjectType, subjectId })
  useEffect(() => {
    // A reset starts a new load without changing the subject. Share one settings request per subject type.
    if (loadedState === "loading" || loadedState === "ready") {
      reactions.primeSettings(subjectType, subjectId)
    }
  }, [reactions, subjectType, subjectId, loadedState])
  useEffect(() => reactions.onReset(clear), [reactions, clear])
  const toggle = useCallback(
    async (emoji: string) => {
      await run(() => reactions.toggle({ subjectType, subjectId, emoji }))
    },
    [reactions, run, subjectType, subjectId]
  )
  const pending = loaded?.pending
  const isPending = useCallback((emoji: string) => pending?.includes(normalizeEmoji(emoji)) === true, [pending])
  return {
    reactions: loaded?.reactions ?? none,
    state: loadedState === undefined || loadedState === "idle" ? "loading" : loadedState,
    error: loaded?.error ?? null,
    toggle,
    writeError,
    isPending
  }
}

/**
 * How reactions work on a record, such as the emoji a picker offers, loaded when it first renders. `null` until it
 * loads.
 */
export function useReactionSettings<Types extends ReactionsTypes = ReactionsTypes>(
  subject: Subject<Types["subjectType"]>
) {
  const { data, error } = reactionsRepository.useReactionSettings(subject)
  return { settings: data ?? null, error }
}

/** The people who reacted with one emoji, such as for a tooltip, loaded when it first renders. */
export function useReactors<Types extends ReactionsTypes = ReactionsTypes>(
  subject: Subject<Types["subjectType"]>,
  emoji: Types["emoji"]
) {
  const reactions = useReactions()
  const { subjectType, subjectId } = subject
  const key = reactionKey(subjectType, subjectId, normalizeEmoji(emoji))
  const loaded = useReactionsState((state) => state.reactors[key])
  const users = useReactionsState((state) => state.users)
  reactionsRepository.useListReactors({ subjectType, subjectId, emoji: normalizeEmoji(emoji) })
  const stale = loaded?.stale === true
  const loadMore = useCallback(
    () => reactions.loadMoreReactors({ subjectType, subjectId, emoji }),
    [reactions, subjectType, subjectId, emoji]
  )
  return {
    userIds: loaded?.userIds ?? [],
    users: users as Readonly<Record<string, UserProfile>>,
    state: loaded?.state ?? "loading",
    error: loaded?.error ?? null,
    /** Whether the record's reactions changed since the list loaded; it loads again, and shows meanwhile. */
    stale,
    hasMore: Boolean(loaded?.cursor),
    loadMore
  }
}
