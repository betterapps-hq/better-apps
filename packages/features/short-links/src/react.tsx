import { createHooks, type Repository, useBetterApps } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient } from "better-apps/client"
import {
  createShortLinksClient,
  linkList,
  type LinkFilter,
  type LinkList,
  type LinkSubject,
  type ShortLinksClient,
  type SignInCheck
} from "./client"
import { createShortLinksRepository as defineRepository } from "./query"

export type ShortLinksRepository<App = BetterApp> = Repository<ReturnType<typeof defineRepository<App>>["endpoints"]>

export function createShortLinksRepository<App = BetterApp>(): ShortLinksRepository<App> {
  return createHooks(defineRepository<App>())
}

export const shortLinksRepository: ShortLinksRepository = /* @__PURE__ */ createShortLinksRepository()

export * from "./client"

export function useShortLinks<App = BetterApp>() {
  return createShortLinksClient(useBetterApps<BetterAppsClient<App>>())
}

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

  const { data, error, isPending } = shortLinksRepository.useListLinks(filter)
  return { ...linkList(data, error, isPending), client, loadMore: () => client.loadMore(filter) }
}

/**
 * Whether a link this browser opened to a record is waiting for its visitor to sign in, so a page they can't see can ask
 * them to. When it's still `true` once they're signed in, their provider hasn't checked that the link's email address
 * is theirs.
 */
export function useNeedsSignIn<SubjectType extends string = string>(subject: LinkSubject<SubjectType>): SignInCheck {
  const { data, isPending, error } = shortLinksRepository.useNeedsSignIn(subject)
  const state = error ? "error" : "ready"
  return { needsSignIn: data?.needsSignIn ?? false, state: isPending ? "loading" : state, error }
}
