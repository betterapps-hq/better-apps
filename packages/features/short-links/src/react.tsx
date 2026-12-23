// React hooks over the short links store, with no UI: apps bring their own share dialog and lists.
import { useBetterApps, useStore } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient } from "better-apps/client"
import { useEffect } from "react"
import {
  createShortLinksClient,
  listKey,
  subjectKey,
  type LinkFilter,
  type LinkList,
  type LinkSubject,
  type ShortLinksClient,
  type ShortLinksState,
  type SignInCheck
} from "./client.js"

export * from "./client.js"

/**
 * The short links client for the nearest `BetterAppsProvider`. Each Better Apps client has one, so every hook shares
 * one store. Pass `typeof app` for the app's subject types.
 */
export function useShortLinks<App = BetterApp>() {
  return createShortLinksClient(useBetterApps<BetterAppsClient<App>>())
}

const idle: LinkList = { links: [], cursor: null, state: "idle", error: null }

/** A list of links as `useLinks` returns it, with the calls that change it. */
export interface LinksResult<SubjectType extends string> extends LinkList {
  /** Loads the next page, when `cursor` says there is one. */
  loadMore(): Promise<void>
  /** The short links client, to make, change and remove links. */
  client: ShortLinksClient<SubjectType>
}

/**
 * A list of links, loaded on first use: one record's, with `subjectType` and `subjectId`, or every link the signed-in
 * person manages. Links made, changed and removed through the same client show at once.
 */
export function useLinks<SubjectType extends string = string>(
  filter: LinkFilter<SubjectType> = {}
): LinksResult<SubjectType> {
  const client = useShortLinks() as unknown as ShortLinksClient<SubjectType>
  const key = listKey(filter)
  const list = useStore(client.store, (state: ShortLinksState) => state.lists[key]) ?? idle
  const { subjectType, subjectId, owner } = filter
  const loaded = list.state
  useEffect(() => {
    if (loaded === "idle") {
      client.load({ subjectType, subjectId, owner }).catch(() => undefined)
    }
  }, [client, subjectType, subjectId, owner, loaded])
  return { ...list, loadMore: () => client.loadMore({ subjectType, subjectId, owner }), client }
}

const unasked: SignInCheck = { needsSignIn: false, state: "idle", error: null }

/**
 * Whether a link this browser opened to a record is waiting for its visitor to sign in, so a page they can't see can ask
 * them to. When it's still `true` once they're signed in, their provider hasn't checked that the link's email address
 * is theirs.
 */
export function useNeedsSignIn<SubjectType extends string = string>(subject: LinkSubject<SubjectType>): SignInCheck {
  const client = useShortLinks() as unknown as ShortLinksClient<SubjectType>
  const { subjectType, subjectId } = subject
  const key = subjectKey(subject)
  const check = useStore(client.store, (state: ShortLinksState) => state.signInChecks[key]) ?? unasked
  const { state } = check
  useEffect(() => {
    if (state === "idle") {
      client.checkSignIn({ subjectType, subjectId }).catch(() => undefined)
    }
  }, [client, subjectType, subjectId, state])
  return check
}
