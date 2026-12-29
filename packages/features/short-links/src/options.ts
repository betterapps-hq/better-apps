import type { Actor, StandardSchemaV1, SubjectArgs, SubjectRef } from "better-apps"

/** What a subject type's `url` receives: the record a link points to. */
export interface LinkTargetArgs {
  subjectType: string
  subjectId: string
  /** The organization the link belongs to, or `null` outside any. */
  orgId: string | null
}

/** The person a link was made for. */
export interface LinkPerson {
  /** Their email address, which links keep in lowercase. */
  email: string
  /** What features call them, up to 100 characters. */
  name: string
}

/** A link as `canShare` sees it: what it would let people do, before it's made or changed. */
export interface SharedLink {
  /** Whether opening it lets people see the record. */
  grantsView: boolean
  /** The app's own data on it, or `null`. */
  metadata: Readonly<Record<string, unknown>> | null
  /** The one person it's for, or `null` for anyone who has it. */
  for: LinkPerson | null
  /** Whether it gives nothing until the visitor signs in. */
  signIn: boolean
}

/** What `canShare` receives: who's sharing, the record, and the link they're making or changing. */
export interface ShareArgs extends SubjectArgs {
  link: SharedLink
}

/** How links work on one subject type, such as `invoice`. */
export interface LinkRules {
  /**
   * Where the record lives in the app: a path, resolved against the link's own address, or an absolute URL. It runs
   * each time a link opens, so links follow the app's routes as they change.
   */
  url: (args: LinkTargetArgs) => string | Promise<string>
  /**
   * Whether the actor can make this `link` to the record. It's asked again when the link's metadata changes, and when a
   * link that lets people in is turned back on or given longer. For such a link made outside any organization, it's also
   * asked on each request, about its maker.
   *
   * Without it, everyone who can see the record can make plain links to it, nobody but trusted server code can make one
   * that lets people in, and the ones people made before let nobody in.
   */
  canShare?: ((args: ShareArgs) => boolean | Promise<boolean>) | undefined
  /**
   * A schema that lets browsers write the `metadata` of links to the record, when `canShare` allows the link. Without
   * one, only server code writes it.
   */
  metadata?: StandardSchemaV1<unknown, Record<string, unknown>> | undefined
}

/** What `validateUrl` receives. */
export interface ValidateUrlArgs {
  url: URL
  /**
   * Who's making or changing the link, or `null` for trusted server code. Someone from an anonymous sign-in is
   * `anonymous`, and anyone can be one.
   */
  actor: Actor | null
  /** The organization the link would belong to, or `null` outside any. */
  orgId: string | null
}

/** What `canManage` receives. */
export interface ManageArgs {
  actor: Actor
  orgId: string
  /**
   * The record the links open, so a rule can differ by kind of record. `null` for a link to a web address, and when
   * they list all of the organization's links, so answer `true` for `null` only when they manage every one.
   */
  subject: SubjectRef | null
}

/** What `notFound` receives. */
export interface NotFoundArgs {
  request: Request
  code: string
}

/** The cookie that remembers links that grant access. */
export interface GrantCookie {
  /** `better-apps-links` by default. */
  name?: string | undefined
  /** How long it lasts, in seconds. 30 days by default. */
  maxAge?: number | undefined
  /**
   * The cookie's `Domain`, such as `example.com`, so links on one host, such as `go.example.com`, grant access on
   * another under it, such as `app.example.com`. Without it, the cookie stays on the link's host.
   */
  domain?: string | undefined
}

/**
 * Whose links a host opens: `"app"` for the app's own host, which opens the links in the app's scope, `{ orgId }` for a
 * domain an organization verified, which opens the links in that organization's scope, or `null` for any other host,
 * which opens none.
 */
export type LinkHost = "app" | { orgId: string } | null

/** What `hosts.resolve` receives. */
export interface ResolveHostArgs {
  /**
   * The host of the request's URL, lowercase and without the port or a trailing dot, such as `links.acme.com`. Headers
   * such as `X-Forwarded-Host` play no part.
   */
  hostname: string
  /**
   * The request that opens a link there, or, when short links check that `origin`'s host is the organization's before
   * making a link in its scope, the action's request: `null` for server code without one.
   */
  request: Request | null
}

/** What `hosts.origin` receives: the links whose short URLs are being written. */
export interface LinkOriginArgs {
  /** The organization that owns the links, or `null` for links made outside any. */
  orgId: string | null
}

/**
 * Where links open, and the host their short URLs use, for an app whose organizations have their own domains, such as
 * the domains feature's. An organization's own links made while it has a ready domain get codes of the organization's,
 * unique on its domains. Every other link's code is unique across the app's own hosts. Short links never import such a
 * feature: the app connects the two.
 */
export interface LinkHosts {
  /** Says whose links a host opens, for the host a link was opened on. It runs before the link is read. */
  resolve: (args: ResolveHostArgs) => LinkHost | Promise<LinkHost>
  /**
   * The origin of an organization's ready domain, such as `https://links.acme.com`, or `null` while it has none. Return
   * a host `resolve` gives the organization: the organization's own links made while it returns one are in the
   * organization's scope and shared there. For links made outside any organization, `orgId` is `null`, and it returns a
   * host `resolve` says is the app's, or `null` for `baseUrl`. Without it, every link is in the app's scope.
   */
  origin?: ((args: LinkOriginArgs) => string | null | Promise<string | null>) | undefined
}

/** How often opening links emits events. */
export interface LinkEventOptions {
  /**
   * The share of opens that emit `link.clicked`, from 0, none, to 1, every one. Each one is an outbox row, written in the
   * same batch as the click count and delivered after the response, so a busy app can sample, such as 0.1 for 1 open
   * in 10. 1 by default. Nothing is written while no feature subscribes to `link.clicked`, whatever the rate.
   */
  clickRate?: number | undefined
  /** The click counts that emit `link.milestone`. 1, 10, 100, 1,000 and 10,000 by default. An empty list emits none. */
  milestones?: readonly number[] | undefined
  /**
   * The most `link.notFound` events each host emits a minute, in each running copy of the app, so guessing codes can't
   * flood the outbox. 10 by default. 0 emits none.
   */
  notFoundPerMinute?: number | undefined
}

/** What `source.urls` receives: the web address a link is about to redirect to. */
export interface SourceUrlArgs {
  url: URL
}

/**
 * Tells the page a link opens which link opened it, as a query parameter on the redirect, so the app can record where a
 * visit came from, such as a booking's source. It reaches the page whatever host it's on, which a cookie on the link's
 * host wouldn't.
 */
export interface LinkSource {
  /** The query parameter that carries the link's code, such as `via` in `/book/intro?via=intro-linkedin`. */
  param: string
  /**
   * Whether links to web addresses carry it too: `true`, a check per address, such as the app's own sites, or `false`,
   * the default, so codes don't reach other sites. Links to records carry it.
   */
  urls?: boolean | ((args: SourceUrlArgs) => boolean | Promise<boolean>) | undefined
  /**
   * Whether links that let people see a record carry it too. Their code is all it takes to see the record, so it would
   * show in the page's address, its history, its logs and any analytics on the page. `false` by default. A link for a
   * person who doesn't sign in never carries it, since its code is all it takes to be them.
   */
  grants?: boolean | undefined
}

/** How short links are set up in an app. */
export interface ShortLinksOptions {
  /** The subject types links can point to, keyed by name. The app or a feature declares each one. */
  subjects?: Readonly<Record<string, LinkRules>> | undefined
  /**
   * Checks a web address a link would go to: `true` allows it, and `false` or a message refuses it. Without it, only the
   * app's server code makes links to web addresses, since anyone with an account could send people to any site under the
   * app's name. No link goes to a `javascript:`, `data:`, `vbscript:` or `file:` URL.
   */
  validateUrl?: ((args: ValidateUrlArgs) => boolean | string | Promise<boolean | string>) | undefined
  /**
   * Who manages an organization's links: the ones it owns, and the ones its members made in it, and makes its URL links.
   * People with the `owner` or `admin` role, by default. Members who may share a record make the organization's links to
   * it either way, and everyone manages the links they made.
   */
  canManage?: ((args: ManageArgs) => boolean | Promise<boolean>) | undefined
  /** Where links open, `/s` by default, so a link is `/s/{code}`. */
  path?: string | undefined
  /**
   * Where the short URLs actions return start, such as `https://go.example.com`, without credentials, a query or a
   * fragment. The request's, by default, and for server code without a request, the path alone. Required with `hosts`.
   */
  baseUrl?: string | undefined
  /**
   * Opens links on organizations' own domains, each only its organization's, and shares them there. An organization's
   * own links made on its domain have codes unique among its links. It needs `baseUrl`, the app's own host. Without
   * it, every host that serves the app opens every link, and codes are unique across the app.
   */
  hosts?: LinkHosts | undefined
  /** The length of generated codes, from 6 to 32. 8 by default. */
  codeLength?: number | undefined
  /** The cookie that remembers links that grant access. */
  cookie?: GrantCookie | undefined
  /**
   * Answers a link that doesn't exist, is turned off or has expired. A plain 404 page by default. It isn't told which,
   * so it can't tell visitors which codes were links once.
   */
  notFound?: ((args: NotFoundArgs) => Response | Promise<Response>) | undefined
  /** How often opening links emits `link.clicked`, `link.milestone` and `link.notFound`. */
  events?: LinkEventOptions | undefined
  /** Adds the link's code to the address it redirects to, so the page knows which link opened it. Off by default. */
  source?: LinkSource | undefined
}

/** Who someone can make a link for: themselves, or their organization. */
export type OwnerType = "user" | "org"

/** A record links point to. */
export interface LinkSubject<SubjectType extends string = string> {
  /** What kind of record it is, such as `invoice`. */
  subjectType: SubjectType
  /** The record's id in the app. */
  subjectId: string
}

/** Any URL, as where a link goes. */
export interface UrlTarget {
  /** Always `url`, as a link's `target` answers. It can be left out. */
  type?: "url" | undefined
  /** A full URL of up to 2048 characters, such as `https://example.com/pricing`. */
  url: string
}

/** One of the app's records, as where a link goes. */
export interface RecordTarget<SubjectType extends string = string> extends LinkSubject<SubjectType> {
  /** Always `subject`, as a link's `target` answers. It can be left out. */
  type?: "subject" | undefined
}

/** Where a link goes: any URL, or one of the app's records. */
export type LinkTarget<SubjectType extends string = string> = UrlTarget | RecordTarget<SubjectType>

/** The input of `create`. */
export interface CreateLinkInput<SubjectType extends string = string> {
  /** Where the link goes: any URL, or one of the app's records. */
  target: LinkTarget<SubjectType>
  /**
   * A code of 1 to 64 letters, digits, `-` and `_`, which isn't case-sensitive. A link that lets people see a record
   * adds a random part to it, so it can be up to 51. A random code, by default.
   */
  code?: string | undefined
  /**
   * `org` for the caller's organization, `user` for the caller. Inside an organization, it's the organization's by
   * default when the caller manages its links or the link lets people see a record, and the caller's otherwise.
   */
  owner?: OwnerType | undefined
  /**
   * Whether opening the link lets people see the record: anyone who has it, unless `for` or `signIn` says otherwise.
   * `false` by default. A link to an organization's record that does is the organization's.
   */
  grantsView?: boolean | undefined
  /**
   * The app's own data, up to 4 KB as JSON, such as whether the link lets people comment. Short links never act on it.
   * The app's rules read it from the link's share. A browser can only write it to a record type with a `metadata` schema.
   */
  metadata?: Record<string, unknown> | null | undefined
  /**
   * The one person the link is for. It needs `grantsView`. Without `signIn`, having the link is all it takes to be that
   * person, so only server code can make one, and nobody but that code sees its address.
   */
  for?: LinkPerson | undefined
  /**
   * Whether the link gives nothing, not even a look at the record, until the visitor signs in, and for a link made `for`
   * someone, until they sign in with that verified address. `false` by default. It needs `grantsView`.
   */
  signIn?: boolean | undefined
  /** When it stops opening, later than now. Never, by default. */
  expiresAt?: Date | string | undefined
}

/** The input of actions on one link. */
export interface LinkInput {
  /** The link's `id`, rather than its `code`. */
  linkId: string
}

/** The input of `update`: which link, and what to change. */
export interface UpdateLinkInput extends LinkInput {
  /** Where the link goes instead. Only a link to a URL can change that. */
  target?: UrlTarget | undefined
  /** `false` stops the link letting people see the record. To let people see one, make a new link. */
  grantsView?: false | undefined
  /** Replaces the app's data for everyone who has the link, up to 4 KB as JSON. `null` clears it. */
  metadata?: Record<string, unknown> | null | undefined
  /** Whether the link opens. One that's off keeps its code and counts. */
  enabled?: boolean | undefined
  /** When it stops opening, later than now, or `null` for never. */
  expiresAt?: Date | string | null | undefined
}

/** The input of `removeOwner`: the user or organization whose links to remove. */
export interface RemoveOwnerInput {
  owner: { type: OwnerType; id: string }
}

/** The input of `removePerson`. */
export interface RemovePersonInput {
  /** The person's email address, which is the `person.id` of what was shared with them. */
  id: string
  /** Only the links in this organization, or outside any for `null`. Every link made for them, by default. */
  orgId?: string | null | undefined
}

/** The input of `list`. */
export interface ListLinksInput<SubjectType extends string = string> {
  /** With `subjectId`, lists one record's links. */
  subjectType?: SubjectType | undefined
  /** With `subjectType`, lists one record's links. */
  subjectId?: string | undefined
  /**
   * Only the caller's own links, `user`, or their organization's, `org`. By default, every link the caller manages: the
   * ones made in their current organization, and their own made outside any. One record's also include the ones the server
   * made for itself outside any organization, when the caller could have made them. `org` lists
   * none for someone who isn't in an organization.
   */
  owner?: OwnerType | undefined
  /**
   * `createdAt`, the default, lists links newest first. `clicks` lists the most opened first, then the newest, such as
   * for top links. Clicks keep coming while someone pages, so a link can move between pages.
   */
  sort?: LinkSort | undefined
  /** The `cursor` of the page before, asked for with the same `sort`. */
  cursor?: string | undefined
  /** How many links a page has: 20 by default, at most 50. */
  limit?: number | undefined
}

/** The order of `list`, by a link's field: newest first, or most opened first. */
export type LinkSort = "createdAt" | "clicks"

/** A range of calendar days in a time zone, both days included, such as the last 30 days where the viewer is. */
export interface DayRangeInput {
  /** The first day, as `YYYY-MM-DD`. */
  from: string
  /** The last day, as `YYYY-MM-DD`. A range has at most 366 days, counting both `from` and `to`. */
  to: string
  /** The IANA time zone the days are in, such as `Europe/Paris`. `UTC` by default. */
  timeZone?: string | undefined
}

/** The input of `clicksByDay`: a link, and the days to count its clicks on. */
export interface ClicksByDayInput extends LinkInput, DayRangeInput {}

/** The input of `clickTotals`: links, and the days to count their clicks over. */
export interface ClickTotalsInput extends DayRangeInput {
  /** The `id`s of up to 50 links, such as a page of `list`. */
  linkIds: readonly string[]
}

/** What `clicksBy` counts clicks by: the host, the visitor's country, the site they came from, or the outcome. */
export type ClickDimension = "host" | "country" | "referrer" | "outcome"

/** The input of `clicksBy`: links, what to count their clicks by, and the days to count over. */
export interface ClicksByInput extends DayRangeInput {
  /** The `id`s of up to 50 links, such as a page of `list`. Their clicks are counted together. */
  linkIds: readonly string[]
  /**
   * What to count by: the host, the visitor's country, the site they came from, or the outcome, which is `granted` for a
   * click on a link that lets people see its record and `opened` for any other.
   */
  by: ClickDimension
  /** How many values to return, the most clicked first: 10 by default, at most 50. */
  limit?: number | undefined
}

/** A click `recordClicks` records: when, and optionally where, the link was opened. */
export interface RecordedClick {
  /** From 2011 to now. */
  at: Date | string
  /** The host it was opened on, such as `links.acme.com`. */
  host?: string | undefined
  /** Two characters, such as `DE`. */
  country?: string | undefined
  /** The page the visitor came from. Only its site is kept, such as `https://news.example`. */
  referrer?: string | undefined
}

/** The input of `recordClicks`: a link, and up to 500 clicks on it. */
export interface RecordClicksInput extends LinkInput {
  clicks: readonly RecordedClick[]
}

/** The subject types a set of options lets links point to. */
export type SubjectTypeOf<Options extends ShortLinksOptions> =
  Options["subjects"] extends Readonly<Record<string, LinkRules>> ? keyof Options["subjects"] & string : never
