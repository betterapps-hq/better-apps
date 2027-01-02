import type { InfiniteData } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { LinkPage } from "./feature"
import type { ShortLink } from "./link"
import type { CreateLinkInput, LinkPerson, OwnerType, ShortLinksOptions, SubjectTypeOf } from "./options"

export type { ClicksBy, ClicksByDay, ClickTotals, LinkPage } from "./feature"
export type { LinkOwner, NewShortLink, ShortLink, ShortLinkTarget } from "./link"
export type {
  ClickDimension,
  ClicksByDayInput,
  ClicksByInput,
  ClickTotalsInput,
  CreateLinkInput,
  DayRangeInput,
  LinkInput,
  LinkPerson,
  LinkSort,
  LinkSubject,
  LinkTarget,
  OwnerType,
  RecordTarget,
  ShortLinksOptions,
  SubjectTypeOf,
  UpdateLinkInput,
  UrlTarget
} from "./options"

type ShortLinksFeatureOf<App> =
  App extends BetterApp<infer Features> ? Extract<Features[number], { id: "shortLinks" }> : never

/** The subject types an app's links can point to, from `typeof app`. */
export type AppLinkSubjectType<App> = [ShortLinksFeatureOf<App>] extends [never]
  ? string
  : ShortLinksFeatureOf<App> extends { options: infer Options extends ShortLinksOptions }
    ? SubjectTypeOf<Options>
    : string

/** Which links a list holds: one record's, or every link the caller manages, narrowed to one owner or not. */
export interface LinkFilter<SubjectType extends string = string> {
  subjectType?: SubjectType | undefined
  subjectId?: string | undefined
  owner?: OwnerType | undefined
}

/** Where a load stands. `error` holds the client error when it failed. */
export type LoadState = "idle" | "loading" | "ready" | "error"

/** One list of links, newest first. */
export interface LinkList {
  links: ShortLink[]
  /** The cursor for the next page, or `null` when every link has loaded. */
  cursor: string | null
  state: LoadState
  error: Error | null
}

/**
 * What a browser can make a link with. One for a person always waits for them to sign in, since only the app's server
 * can make one that doesn't.
 */
export type BrowserLinkInput<SubjectType extends string = string> = Omit<
  CreateLinkInput<SubjectType>,
  "for" | "signIn"
> &
  ({ for?: undefined; signIn?: boolean | undefined } | { for: LinkPerson; signIn: true })

const date = (value: string | null) => (value === null ? null : new Date(value))

/** A link as JSON carried it, with its dates back as `Date`s. */
export function linkFromJson(link: Serialized<ShortLink>): ShortLink {
  return {
    ...link,
    expiresAt: date(link.expiresAt),
    lastClickedAt: date(link.lastClickedAt),
    createdAt: new Date(link.createdAt),
    updatedAt: new Date(link.updatedAt)
  }
}

type Loaded = InfiniteData<Serialized<LinkPage>, string | null>
export function linkList(data: Loaded | undefined, error: Error | null, pending: boolean): LinkList {
  const pages = data?.pages ?? []
  const emptyState = pending ? "loading" : "idle"
  const status = data ? "ready" : emptyState
  const rows = pages.flatMap((page) => page.links)
  return {
    links: [...new Map(rows.map((link) => [link.id, linkFromJson(link)])).values()],
    cursor: pages.at(-1)?.cursor ?? null,
    state: error ? "error" : status,
    error
  }
}
