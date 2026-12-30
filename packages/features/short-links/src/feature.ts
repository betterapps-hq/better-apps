import {
  setupFeature,
  guestCookie,
  maxIdLength,
  type ActionContext,
  type Actor,
  type EventContext,
  type EventHandlers,
  type RouteContext,
  type SubjectRef,
  type StandardSchemaV1,
  type Where,
  type WriteOperation
} from "better-apps"
import { z } from "zod"
import { clickOf, grant, passed, perMinuteLimit, sampled, siteOf, type ClickRecord } from "./activity.js"
import { chunks } from "./chunks.js"
import { codeLimits, generateCode, isValidCode, normalizeCode, reportedCode } from "./codes.js"
import { httpUrl, resolve, rulesFor, rulesOf, type Config } from "./config.js"
import { grantCookie, grantEntries, grantKey, reachesHost } from "./cookie.js"
import { dayLimits, maxRangeDays, rangeOf, slotOf } from "./days.js"
import { ShortLinksError } from "./errors.js"
import { shortLinkEvents, type LinkField, type ShortLinksEventData } from "./events.js"
import { shortLinksHttp } from "./http.js"
import {
  appOwner,
  isOpen,
  isPersonalKey,
  isServersGrant,
  ownerKey,
  toLink,
  type NewShortLink,
  type ShortLink
} from "./link.js"
import type {
  ClickDimension,
  ClicksByDayInput,
  ClicksByInput,
  ClickTotalsInput,
  CreateLinkInput,
  LinkInput,
  LinkRules,
  LinkSubject,
  ListLinksInput,
  OwnerType,
  RecordClicksInput,
  RecordedClick,
  RemoveOwnerInput,
  RemovePersonInput,
  ShortLinksOptions,
  SubjectTypeOf,
  UpdateLinkInput
} from "./options.js"
import { decodeCursor, encodeCursor, readPage } from "./pages.js"
import { clickModel, linkModel, shortLinksSchema, type ClickRow, type LinkRow } from "./schema.js"
import { allowsLink, awaitsSignIn, grantsFor } from "./shares.js"

const { defineAction, defineRoute, defineFeature } = setupFeature({ events: shortLinkEvents })

/** A page of links, in the order `list` was asked for: newest first, or most opened first with `sort: "clicks"`. */
export interface LinkPage {
  /** The page's links, in order. */
  links: ShortLink[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
}

/** One link's clicks on each day of a range, in a time zone. */
export interface ClicksByDay {
  /** Every day of the range, in order, including days without clicks. */
  days: {
    /** The day, as `YYYY-MM-DD`. */
    date: string
    clicks: number
  }[]
  /** The clicks over the whole range. */
  total: number
}

/** Links' clicks over a range of days. */
export interface ClickTotals {
  /** The links asked for that the caller manages, in the order asked. */
  links: {
    /** The link's `id`. */
    id: string
    /** Its clicks over the range. */
    clicks: number
  }[]
  /** Their clicks together. */
  total: number
}

/** Links' clicks over a range of days, counted by host, country, referring site or outcome. */
export interface ClicksBy {
  /**
   * The most clicked values first, up to `limit`, such as `{ value: "DE", clicks: 31 }`. `null` counts clicks without
   * one, such as visits with no `Referer`.
   */
  values: {
    /** A host, a country, a site, or the outcome `opened` or `granted`. `null` for clicks without one. */
    value: string | null
    clicks: number
  }[]
  /** All the links' clicks over the range, including those of values past `limit`. */
  total: number
}

/** Size limits. */
export const limits = {
  linksPerPage: 20,
  maxLinksPerPage: 50,
  urlLength: 2048,
  /** The most the app's own data on a link takes, as JSON. */
  metadataBytes: 4 * 1024,
  /** The longest name of a person a link is for. */
  personName: 100,
  /** The longest range clicks are counted over, in days. */
  maxRangeDays,
  /** The most clicks `recordClicks` records in one call. */
  maxRecordedClicks: 500,
  /** How many values `clicksBy` returns by default, and at most. */
  clickValues: 10,
  maxClickValues: 50,
  ...codeLimits
} as const

/** What the actions receive. A `trusted` call manages any link, and the ones it makes are the server's own. */
type Context = ActionContext<unknown, typeof shortLinkEvents>

const refusedSchemes = new Set(["javascript:", "data:", "vbscript:", "file:"])

/** Where a call's links live on the app's own host: `baseUrl`, or the request's origin, with the path. */
function prefixOf(config: Config, request: Request | null): string {
  return `${config.baseUrl ?? (request ? new URL(request.url).origin : "")}${config.path}`
}

/** The origin `hosts.origin` returned, or the setup error that says it isn't one. */
function originOf(value: string): string {
  const parsed = httpUrl.safeParse(value)
  if (!parsed.success) {
    throw new Error(
      `Short links' \`hosts.origin\` returned "${value}", which isn't an http or https origin, such as https://links.acme.com.`
    )
  }
  return new URL(parsed.data).origin
}

/** Where links' short URLs go within one call, and which scope a new link is made in. */
interface Prefixer {
  /** The prefix of a link's short URL, such as `https://links.acme.com/s`, or `null` while no host opens it. */
  of: (row: LinkRow) => Promise<string | null>
  /** Whether the cookie a link that grants access sets, where its short URL leads, reaches the record. */
  reaches: (row: LinkRow) => Promise<boolean>
  /**
   * The scope a new link is made in: its organization's, for an organization's own link shared on the organization's
   * domain, and the app's, `""`, for every other.
   */
  scopeOf: (row: LinkRow) => Promise<string>
}

/** Loads each key once, sharing the promise with later asks for the same key. */
function loadOnce<T>(): (key: string, load: () => T | Promise<T>) => Promise<T> {
  const loaded = new Map<string, Promise<T>>()
  return (key, load) => {
    let pending = loaded.get(key)
    if (!pending) {
      pending = Promise.resolve().then(load)
      loaded.set(key, pending)
    }
    return pending
  }
}

/**
 * Where each link's short URL goes in a call. A link in an organization's scope is on the host `hosts.origin` gives the
 * organization, and has none while it gives none, or while the cookie a link that grants access sets wouldn't reach the
 * record from there. A link made outside any organization is on `hosts.origin`'s host for
 * links outside any, when the cookie a link that grants access sets reaches the record from there. Every other link is
 * on the app's own host, and so is every link for a person who doesn't sign in, whose code is only ever the app's to
 * hand out. Each organization's origin, and each record's `url`, is asked once per call.
 */
function prefixer(config: Config, request: Request | null): Prefixer {
  const own = prefixOf(config, request)
  const origin = config.hosts?.origin
  const origins = loadOnce<string | null>()
  const urls = loadOnce<string>()
  /** The prefix on the host `hosts.origin` gives an organization, or links outside any for `""`, or `null`. */
  const originPrefix = async (orgId: string): Promise<string | null> => {
    if (!origin) {
      return null
    }
    const found = await origins(orgId, async () => {
      const value = await origin({ orgId: orgId === "" ? null : orgId })
      return value === null ? null : originOf(value)
    })
    return found === null ? null : `${found}${config.path}`
  }
  /**
   * Whether a link under `prefix` that grants access sets a cookie that reaches its record. Without a whole prefix,
   * which actions called without a request or `baseUrl` have, there's no host to tell from, so it's taken to reach.
   */
  const reachesFrom = async (row: LinkRow, prefix: string): Promise<boolean> => {
    const page = await pageOf(row, prefix)
    return !row.grantsView || page === null || reachesHost(prefix, page, config.cookie.domain)
  }
  /** The address of a link's record, for a link under `prefix`, or `null` for a link to a URL or without a host. */
  const pageOf = async (row: LinkRow, prefix: string): Promise<string | null> => {
    const rules = rulesFor(config, row.subjectType)
    const { subjectType, subjectId } = row
    if (!rules || subjectType === null || subjectId === null || !URL.canParse(prefix)) {
      return null
    }
    const orgId = row.orgId === "" ? null : row.orgId
    const path = await urls(JSON.stringify([subjectType, subjectId, row.orgId]), () =>
      rules.url({ subjectType, subjectId, orgId })
    )
    return new URL(path, `${prefix}/${row.code}`).href
  }
  /** `hosts.origin`'s prefix for the link's organization, or outside any, when the link's cookie reaches from there. */
  const sharedOf = async (row: LinkRow): Promise<string | null> => {
    const shared = await originPrefix(row.orgId)
    return shared !== null && (await reachesFrom(row, shared)) ? shared : null
  }
  const of = async (row: LinkRow): Promise<string | null> => {
    if (isPersonalKey(row)) {
      return own
    }
    if (row.scope !== "") {
      // No other host opens the link, so it has no short URL where its cookie wouldn't reach the record, such as after
      // `origin` moves from a subdomain under the cookie's domain to one of the organization's own domains.
      return sharedOf(row)
    }
    return (row.orgId === "" ? await sharedOf(row) : null) ?? own
  }
  const isOrgs = (row: LinkRow) => row.orgId !== "" && row.owner === ownerKey("org", row.orgId)
  const resolved = loadOnce<Awaited<ReturnType<NonNullable<Config["hosts"]>["resolve"]>> | undefined>()
  /** Whose links `hosts.resolve` says the host of an address opens. */
  const opensAt = async (address: string) => {
    const hostname = new URL(address).hostname.replace(/\.$/, "")
    return resolved(hostname, () => config.hosts?.resolve({ hostname, request }))
  }
  /**
   * Whether `hosts.resolve` gives the organization the host of an address, so its own links open there. An origin that
   * names one of the app's hosts, say, keeps the organization's links in the app's scope.
   */
  const opensOn = async (orgId: string, address: string): Promise<boolean> => {
    const host = await opensAt(address)
    return typeof host === "object" && host !== null && host.orgId === orgId
  }
  return {
    of,
    reaches: async (row) => {
      const prefix = await of(row)
      if (prefix === null || (await reachesFrom(row, prefix))) {
        return true
      }
      // A link for a person who doesn't sign in is always on the app's host, which sends them on to the record's own
      // host, so it's enough that the link opens there.
      const page = isPersonalKey(row) ? await pageOf(row, prefix) : null
      return page !== null && ((await opensAt(page)) === "app" || (isOrgs(row) && (await opensOn(row.orgId, page))))
    },
    scopeOf: async (row) => {
      const shared = config.hosts && isOrgs(row) && !isPersonalKey(row) ? await sharedOf(row) : null
      return shared !== null && (await opensOn(row.orgId, shared)) ? row.orgId : ""
    }
  }
}

/**
 * A row as actions return it, with its short URL from `prefix`. A code that only some callers may have is left out, as
 * events need it, unless `reveal` says this one may, as trusted calls may.
 */
async function present(prefix: Prefixer, row: LinkRow, reveal = false): Promise<ShortLink> {
  return toLink(row, await prefix.of(row), reveal)
}

/** A row as the caller gets it, with its code only when they may have it. */
async function presentTo(config: Config, context: Context, prefix: Prefixer, row: LinkRow): Promise<ShortLink> {
  const [reveal] = await mayHaveCodes(config, context, [row])
  return present(prefix, row, reveal)
}

/**
 * Whether the caller may have each link's code. Managing a link doesn't take its code, so the one of a link for a person
 * who doesn't sign in is only for trusted calls. The code of a link the server made for itself that lets people see its
 * record is also for whoever sees the record and could share it that way.
 */
async function mayHaveCodes(config: Config, context: Context, rows: readonly LinkRow[]): Promise<boolean[]> {
  const { actor, subjects, trusted } = context
  const records = rows.map((row) => (isServersGrant(row) && !isPersonalKey(row) ? recordOf(row) : null))
  const asked = trusted || !actor ? [] : records.flatMap((ref) => (ref ? [{ actor, ...ref }] : []))
  const seen = asked.length > 0 ? await subjects.canViewMany(asked) : []
  const sees = new Set(asked.filter((_, index) => seen[index]).map((ref) => JSON.stringify(recordKey(ref))))
  return Promise.all(
    rows.map(async (row, index) => {
      const ref = records[index]
      if (trusted || !ref) {
        return trusted || !isPersonalKey(row)
      }
      return actor !== null && sees.has(JSON.stringify(recordKey(ref))) && couldMake(config, actor, ref, row)
    })
  )
}

const recordKey = ({ subjectType, subjectId }: SubjectRef) => [subjectType, subjectId]

/** Whether an actor manages an organization's links to a record or, for `null`, to web addresses and all of them. */
async function managesOrg(config: Config, actor: Actor, orgId: string, subject: SubjectRef | null): Promise<boolean> {
  return actor.orgId === orgId && (await config.canManage({ actor, orgId, subject })) === true
}

/** The record a link opens, or `null` for a link to a URL. */
function recordOf(row: Pick<LinkRow, "subjectType" | "subjectId">): SubjectRef | null {
  const { subjectType: type, subjectId: id } = row
  return type === null || id === null ? null : { subjectType: type, subjectId: id }
}

/**
 * Whether the caller manages a link: trusted server code, the owner of a link made outside any organization, or, for a
 * link made in one, a member who owns or made it and the organization's managers. One the server made for itself outside
 * any organization has nobody of its own, so it's managed by whoever could make it: people who can see its record and
 * whom `canShare` allows.
 */
async function manages(config: Config, context: Context, row: LinkRow): Promise<boolean> {
  if (context.trusted) {
    return true
  }
  const { actor } = context
  if (!actor) {
    return false
  }
  if (row.owner === appOwner) {
    const ref = recordOf(row)
    return ref !== null && (await context.subjects.canView(actor, ref)) && couldMake(config, actor, ref, row)
  }
  if (row.orgId === "") {
    return row.owner === ownerKey("user", actor.userId)
  }
  // A link made in an organization is managed from inside it, so someone who leaves can't change it any more, and the
  // organization's managers can turn off what they left behind.
  if (actor.orgId !== row.orgId) {
    return false
  }
  return (
    row.owner === ownerKey("user", actor.userId) ||
    row.createdBy === actor.userId ||
    managesOrg(config, actor, row.orgId, recordOf(row))
  )
}

/** Whether `canShare` names someone who could make a link the server made for itself. Nobody could without one. */
async function couldMake(config: Config, actor: Actor, ref: SubjectRef, row: LinkRow): Promise<boolean> {
  const rules = rulesFor(config, ref.subjectType)
  return rules?.canShare !== undefined && allowsLink(rules, actor, ref, row)
}

/** A code in a scope, which is one link at most. */
const inScope = (code: string, scope: string): Where[] => [
  { field: "code", value: normalizeCode(code) },
  { field: "scope", value: scope }
]

/**
 * An organization's own link with a code of the app's, such as one made before its domain was ready. Its domains open it
 * for a code their scope doesn't have.
 */
const orgsOwnInApp = (code: string, orgId: string): Where[] => [
  ...inScope(code, ""),
  { field: "owner", value: ownerKey("org", orgId) }
]

const missingLink = () => new ShortLinksError("NOT_FOUND", "That link doesn't exist, or you can't manage it.")

/** A link the caller manages, by its id, or the error that says why not. */
async function requireLink(config: Config, context: Context, id: string): Promise<LinkRow> {
  const row = await context.db.findOne<LinkRow>({ model: linkModel, where: [{ field: "id", value: id }] })
  if (row && (await manages(config, context, row))) {
    return row
  }
  if (!context.actor && !context.trusted) {
    throw new ShortLinksError("UNAUTHENTICATED", "Sign in to manage links.")
  }
  throw missingLink()
}

/** A URL a link may point to, written the WHATWG URL parser's way, or the error that says why not. */
async function checkUrl(config: Config, context: Context, raw: string, orgId: string): Promise<string> {
  // Whoever can sign up could otherwise send people to any site under the app's name.
  if (!config.validateUrl && context.source === "http") {
    throw new ShortLinksError("FORBIDDEN", "Links can only open pages in this app.")
  }
  if (!URL.canParse(raw)) {
    throw new ShortLinksError("INVALID_INPUT", "Enter a full URL, such as https://example.com.")
  }
  const url = new URL(raw)
  if (refusedSchemes.has(url.protocol)) {
    throw new ShortLinksError("INVALID_INPUT", `Links can't point to ${url.protocol} URLs.`)
  }
  if (url.href.length > limits.urlLength) {
    throw new ShortLinksError("INVALID_INPUT", `URLs can be up to ${limits.urlLength} characters.`)
  }
  if (config.validateUrl) {
    const verdict = await config.validateUrl({ url, actor: context.actor, orgId: orgId === "" ? null : orgId })
    if (verdict !== true) {
      throw new ShortLinksError("INVALID_INPUT", typeof verdict === "string" ? verdict : "That URL isn't allowed here.")
    }
  }
  return url.href
}

/** Refuses an expiry that isn't later than now. */
function checkExpiry(expiresAt: Date | null | undefined): void {
  if (expiresAt && expiresAt.getTime() <= Date.now()) {
    throw new ShortLinksError("INVALID_INPUT", "Pick an expiry time in the future.")
  }
}

/**
 * Refuses a link the caller can't make, or change to be as `link` describes: one to a record they can't see, or one
 * `canShare` refuses. Trusted server code may make any.
 */
async function checkShare(
  context: Context,
  rules: LinkRules,
  ref: SubjectRef,
  link: Parameters<typeof allowsLink>[3]
): Promise<void> {
  if (context.trusted) {
    return
  }
  const { actor } = context
  if (!actor || !(await context.subjects.canView(actor, ref))) {
    throw new ShortLinksError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
  }
  if (!(await allowsLink(rules, actor, ref, link))) {
    throw new ShortLinksError("FORBIDDEN", "You can't share this that way.")
  }
}

/**
 * Refuses access through a link that can't give it: one made in another organization than the record's, or one a member
 * owns rather than the organization.
 */
async function checkGrant(context: Context, ref: SubjectRef, link: Pick<LinkRow, "owner" | "orgId">): Promise<void> {
  if (((await context.subjects.getOrgId(ref, context.actor)) ?? "") !== link.orgId) {
    throw new ShortLinksError("INVALID_INPUT", "Only links made in the record's organization can let people see it.")
  }
  if (link.orgId !== "" && link.owner !== ownerKey("org", link.orgId)) {
    throw new ShortLinksError("INVALID_INPUT", "Only your organization's links can let people see its records.")
  }
}

/**
 * The app's data for a link, checked: up to 4 KB as JSON, and from a browser, only what the record type's `metadata`
 * schema takes, where `canShare` says who may share.
 */
async function checkMetadata(
  context: Context,
  rules: LinkRules | undefined,
  metadata: Record<string, unknown> | null
): Promise<Record<string, unknown> | null> {
  let checked = metadata
  if (context.source === "http") {
    if (!rules?.metadata || !rules.canShare) {
      throw new ShortLinksError("FORBIDDEN", "Only the app's server can set this link's metadata.")
    }
    if (metadata !== null) {
      const result = await rules.metadata["~standard"].validate(metadata)
      if (result.issues) {
        throw new ShortLinksError("INVALID_INPUT", "The link's metadata isn't valid.", { issues: result.issues })
      }
      checked = result.value
    }
  }
  if (new TextEncoder().encode(JSON.stringify(checked)).length > limits.metadataBytes) {
    throw new ShortLinksError("INVALID_INPUT", `A link's metadata can be up to ${limits.metadataBytes / 1024} KB.`)
  }
  return checked
}

/**
 * Refuses a link that names a person or waits for sign-in when it can't keep that promise. A link for a person who
 * doesn't sign in is a key to being them, so only the app's server makes one, on the app's own address. One that waits
 * for them to sign in needs a provider that says whose address is whose.
 */
function checkAudience(config: Config, context: Context, input: Parsed<CreateLinkInput>): void {
  if (input.for === undefined && input.signIn !== true) {
    return
  }
  if (!input.grantsView) {
    throw new ShortLinksError("INVALID_INPUT", "Only links that let people see a record can use `for` or `signIn`.")
  }
  if (input.for === undefined) {
    return
  }
  if (input.signIn) {
    if (!context.identity.getUsers) {
      throw new ShortLinksError(
        "INVALID_INPUT",
        "This app can't check people's email addresses, so a link for someone can't wait for them to sign in."
      )
    }
    return
  }
  if (context.source === "http") {
    throw new ShortLinksError("FORBIDDEN", "Only the app's server can make a link for someone who doesn't sign in.")
  }
  if (config.baseUrl === undefined) {
    throw new ShortLinksError("INVALID_INPUT", "Links for someone who doesn't sign in need short links' `baseUrl`.")
  }
}

/**
 * Refuses a link that would grant access from a host whose cookie can't reach the record, since the grant would fail
 * without a word. The link is shared on its organization's host when the cookie reaches the record from there, and on
 * the app's own host otherwise.
 */
async function checkReach(prefixes: Prefixer, fields: Omit<LinkRow, "id" | "code">): Promise<void> {
  if (fields.grantsView && !(await prefixes.reaches({ id: "", code: "", ...fields }))) {
    throw new ShortLinksError(
      "INVALID_INPUT",
      "Links can't let people see this record, since its page is on a domain they can't give access to."
    )
  }
}

/** Data as JSON with every object's keys in order, since a database may keep them in another. */
function sortedJson(data: unknown): string {
  return JSON.stringify(data, (_, value: unknown) =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value
  )
}

/** Whether two expiries are the same, where `null` is never. */
function sameTime(a: Date | null, b: Date | null): boolean {
  return a === null || b === null ? a === b : a.getTime() === b.getTime()
}

/**
 * Schedules `link.expired` for a link's expiry, held by the outbox until then, in the batch that saves the expiry. Its
 * token is the link's, so changing or clearing the expiry, or removing the link, leaves it doing nothing. It names
 * nobody, and so does `link.expired`, since whoever set the expiry has no part in the moment it passes.
 */
function scheduleExpiry(context: Context, row: Pick<LinkRow, "id" | "expiresAt" | "expiryToken">): void {
  if (row.expiresAt !== null && row.expiryToken !== null) {
    const data = { linkId: row.id, token: row.expiryToken }
    context.emit("expiry.scheduled", data, { author: null, availableAt: row.expiresAt })
  }
}

/**
 * A link's scheduled expiry, from its `expiry.scheduled` event: `link.expired`, unless the link is gone or its expiry
 * changed since. The token is cleared in the batch that writes the event, so a retried delivery emits it once. It's
 * emitted whether or not the link is on.
 */
async function expire(
  config: Config,
  context: EventContext<typeof shortLinkEvents>,
  data: ShortLinksEventData["expiry.scheduled"]
): Promise<void> {
  const byId: Where = { field: "id", value: data.linkId }
  const row = await context.db.findOne<LinkRow>({ model: linkModel, where: [byId] })
  if (!row || row.expiryToken !== data.token || row.expiresAt === null) {
    return
  }
  if (row.expiresAt.getTime() > Date.now()) {
    // Delivered early, such as by a run whose clock is behind the one that wrote it: wait for the expiry.
    context.emit("expiry.scheduled", data, { availableAt: row.expiresAt })
    return
  }
  context.emit("link.expired", { link: await present(prefixer(config, null), row) })
  await context.db.batch([
    {
      type: "update",
      model: linkModel,
      where: [byId, { field: "expiryToken", value: data.token }],
      update: { expiryToken: null }
    }
  ])
}

/** Whether `next` is later than `current`, where `null` is never. */
function isLater(next: Date | null, current: Date | null): boolean {
  if (next === null) {
    return current !== null
  }
  return current !== null && next.getTime() > current.getTime()
}

/** An input once it's checked: its moments are `Date`s. */
type Parsed<Input> = Omit<Input, "expiresAt"> & { expiresAt?: Date | null | undefined }

const id = z.string().min(1).max(maxIdLength)
const url = z.string().min(1).max(limits.urlLength)
const owner = z.enum(["user", "org"])
/** A moment: a `Date`, or ISO text with its offset. Not coerced, or a number would pass for one. */
const moment = z.union(
  [z.date(), z.iso.datetime({ offset: true }).transform((text) => new Date(text))],
  "Use a date, or ISO text such as 2027-01-05T09:00:00Z."
)
const metadata = z.record(z.string(), z.unknown()).nullable().optional()
/** An email address as links store it, in lowercase, so it's the same person however they write it. */
const email = z.string().trim().toLowerCase().max(254)
const subject = { subjectType: id, subjectId: id }
const urlTarget = z.strictObject({ type: z.literal("url").optional(), url })
const day = z.iso.date("Enter days as YYYY-MM-DD, such as 2026-11-10.")
const days = {
  from: day,
  to: day,
  timeZone: z.string().min(1).max(64).optional()
}
const linkIds = z.array(id).min(1).max(limits.maxLinksPerPage)

interface Inputs {
  create: z.ZodType<Parsed<CreateLinkInput>, CreateLinkInput>
  link: z.ZodType<LinkInput, LinkInput>
  list: z.ZodType<ListLinksInput, ListLinksInput>
  update: z.ZodType<Parsed<UpdateLinkInput>, UpdateLinkInput>
  subject: z.ZodType<LinkSubject, LinkSubject>
  removeOwner: z.ZodType<RemoveOwnerInput, RemoveOwnerInput>
  removePerson: z.ZodType<RemovePersonInput, RemovePersonInput>
  clicksByDay: z.ZodType<ClicksByDayInput, ClicksByDayInput>
  clickTotals: z.ZodType<ClickTotalsInput, ClickTotalsInput>
  clicksBy: z.ZodType<ClicksByInput, ClicksByInput>
  recordClicks: z.ZodType<RecordClicksInput, RecordClicksInput>
}

const inputs: Inputs = {
  create: z.strictObject({
    target: z.union([urlTarget, z.strictObject({ type: z.literal("subject").optional(), ...subject })]),
    code: z.string().min(1).max(limits.maxCode).optional(),
    owner: owner.optional(),
    grantsView: z.boolean().optional(),
    metadata,
    for: z
      .strictObject({
        email: email.pipe(z.email({ pattern: z.regexes.unicodeEmail })),
        name: z.string().trim().min(1).max(limits.personName)
      })
      .optional(),
    signIn: z.boolean().optional(),
    expiresAt: moment.optional()
  }),
  link: z.strictObject({ linkId: id }),
  list: z.strictObject({
    subjectType: id.optional(),
    subjectId: id.optional(),
    owner: owner.optional(),
    sort: z.enum(["createdAt", "clicks"]).optional(),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.int().min(1).max(limits.maxLinksPerPage).optional()
  }),
  update: z.strictObject({
    linkId: id,
    target: urlTarget.optional(),
    grantsView: z.literal(false).optional(),
    metadata,
    enabled: z.boolean().optional(),
    expiresAt: moment.nullable().optional()
  }),
  subject: z.strictObject(subject),
  removeOwner: z.strictObject({ owner: z.strictObject({ type: owner, id }) }),
  removePerson: z.strictObject({ id: email.min(1), orgId: id.nullable().optional() }),
  clicksByDay: z.strictObject({ linkId: id, ...days }),
  clickTotals: z.strictObject({ linkIds, ...days }),
  clicksBy: z.strictObject({
    linkIds,
    by: z.enum(["host", "country", "referrer", "outcome"]),
    limit: z.int().min(1).max(limits.maxClickValues).optional(),
    ...days
  }),
  recordClicks: z.strictObject({
    linkId: id,
    clicks: z
      .array(
        z.strictObject({
          at: moment,
          host: z
            .string()
            .min(1)
            .max(253)
            .regex(/^[a-z0-9.-]+$/i)
            .optional(),
          country: z
            .string()
            .regex(/^[A-Z0-9]{2}$/)
            .optional(),
          referrer: url.optional()
        })
      )
      .min(1)
      .max(limits.maxRecordedClicks)
  })
}

/** Whose a new link is, and the organization it's made in, `""` for none. */
type Belonging = Pick<LinkRow, "owner" | "orgId" | "createdBy">

/** Whose a link someone makes is: their organization's or their own. */
async function belongingOf(config: Config, actor: Actor, input: Parsed<CreateLinkInput>): Promise<Belonging> {
  const ref = "url" in input.target ? null : recordOf(input.target)
  const manager = actor.orgId !== null && (await managesOrg(config, actor, actor.orgId, ref))
  // Inside an organization, a manager's links and links that grant access are the organization's by default, and
  // other links their maker's.
  const ownerType: OwnerType =
    input.owner ?? (actor.orgId !== null && (manager || input.grantsView === true) ? "org" : "user")
  const orgId = actor.orgId ?? ""
  if (ownerType === "user") {
    return { owner: ownerKey("user", actor.userId), orgId, createdBy: actor.userId }
  }
  if (actor.orgId === null) {
    throw new ShortLinksError("INVALID_INPUT", "You're not in an organization, so the link can only be yours.")
  }
  // A member who may share a record can make the organization's link to it. Other links need a manager.
  if (!manager && "url" in input.target) {
    throw new ShortLinksError("FORBIDDEN", "You can't make links for your organization.")
  }
  return { owner: ownerKey("org", orgId), orgId, createdBy: actor.userId }
}

/** Whose a link the server makes for itself is: the record's organization, or the app when there's none. */
async function serversOwn(context: Context, input: Parsed<CreateLinkInput>): Promise<Belonging> {
  if (input.owner !== undefined) {
    throw new ShortLinksError(
      "INVALID_INPUT",
      "A link the server makes for itself takes no `owner`. Pass an `actor` to make someone's link."
    )
  }
  const orgId = "url" in input.target ? null : await context.subjects.getOrgId(input.target)
  return orgId === null
    ? { owner: appOwner, orgId: "", createdBy: "" }
    : { owner: ownerKey("org", orgId), orgId, createdBy: "" }
}

async function create(config: Config, context: Context): Promise<{ link: NewShortLink }> {
  const input = context.input as Parsed<CreateLinkInput>
  const { actor } = context
  if (!actor && !context.trusted) {
    throw new ShortLinksError("UNAUTHENTICATED", "Sign in to make links.")
  }
  checkAudience(config, context, input)
  const belonging = actor ? await belongingOf(config, actor, input) : await serversOwn(context, input)
  const { owner, orgId } = belonging
  if (input.code !== undefined && !isValidCode(input.code)) {
    throw new ShortLinksError("INVALID_INPUT", "Codes are 1 to 64 letters, digits, - and _.")
  }
  const chosen = input.code === undefined ? undefined : normalizeCode(input.code)
  // The code is all it takes to see the record, so a link that grants access always has a long random part.
  const chosenLimit = codeLimits.maxCode - codeLimits.granting - 1
  if (input.grantsView && chosen !== undefined && chosen.length > chosenLimit) {
    throw new ShortLinksError(
      "INVALID_INPUT",
      `Codes of links that let people see a record are up to ${chosenLimit} characters, before the random part.`
    )
  }
  checkExpiry(input.expiresAt)
  const prefixes = prefixer(config, context.request)
  /** What the link lets people do, and whom. */
  const sharing: Pick<LinkRow, "grantsView" | "metadata" | "forEmail" | "forName" | "signIn"> = {
    grantsView: input.grantsView === true,
    metadata: null,
    forEmail: input.for?.email ?? null,
    forName: input.for?.name ?? null,
    signIn: input.signIn === true
  }
  let target: Pick<LinkRow, "url" | "subjectType" | "subjectId">
  if ("url" in input.target) {
    if (input.grantsView) {
      throw new ShortLinksError("INVALID_INPUT", "Only links to records can let people see them.")
    }
    if (input.metadata) {
      sharing.metadata = await checkMetadata(context, undefined, input.metadata)
    }
    const url = await checkUrl(config, context, input.target.url, orgId)
    target = { url, subjectType: null, subjectId: null }
  } else {
    const ref = { subjectType: input.target.subjectType, subjectId: input.target.subjectId }
    const rules = rulesOf(config, ref.subjectType)
    if (input.metadata) {
      sharing.metadata = await checkMetadata(context, rules, input.metadata)
    }
    await checkShare(context, rules, ref, sharing)
    const recordOrg = (await context.subjects.getOrgId(ref, actor)) ?? ""
    if (owner === ownerKey("org", orgId) && recordOrg !== "" && recordOrg !== orgId) {
      throw new ShortLinksError("INVALID_INPUT", "Your organization's links can only point to its own records.")
    }
    if (input.grantsView) {
      await checkGrant(context, ref, belonging)
    }
    target = { url: null, ...ref }
  }
  const random = chosen === undefined || input.grantsView === true
  const codeFor = (): string => {
    if (!input.grantsView) {
      return chosen ?? generateCode(config.codeLength)
    }
    return chosen === undefined
      ? generateCode(Math.max(config.codeLength, codeLimits.granting))
      : `${chosen}-${generateCode(codeLimits.granting)}`
  }
  const fields: Omit<LinkRow, "id" | "code"> = {
    scope: "",
    ...belonging,
    ...target,
    ...sharing,
    enabled: true,
    expiresAt: input.expiresAt ?? null,
    expiryToken: input.expiresAt ? crypto.randomUUID() : null,
    clicks: 0,
    lastClickedAt: null,
    createdAt: context.now,
    updatedAt: context.now
  }
  // An organization's own link, shared on its domain, has a code of the organization's. Every other has one of the app's.
  fields.scope = await prefixes.scopeOf({ id: "", code: "", ...fields })
  await checkReach(prefixes, fields)
  // A code with a random part is tried up to three times, with a new one each time it's taken. A taken code is told apart from other failed
  // writes by reading it back, in the link's scope only, so nothing is told about other scopes' codes.
  for (let attempt = 1; ; attempt += 1) {
    const row: LinkRow = { id: crypto.randomUUID(), code: codeFor(), ...fields }
    let cause: unknown
    // On the organization's domains, its own older link with the app's code opens for a code their scope doesn't have,
    // so a new link there can't take that code and hide it. This reads only the organization's own links.
    const hides =
      row.scope !== "" &&
      (await context.db.findOne({ model: linkModel, where: orgsOwnInApp(row.code, row.scope), select: ["id"] })) !==
        null
    if (!hides) {
      context.emit("link.created", { link: await present(prefixes, row) })
      scheduleExpiry(context, row)
      try {
        await context.db.batch([{ type: "create", model: linkModel, data: row }])
        // Only the server makes a link whose code is kept from everyone else, and this is its chance to send it.
        return { link: { ...(await present(prefixes, row, true)), code: row.code } }
      } catch (error) {
        if (!(await context.db.findOne({ model: linkModel, where: inScope(row.code, row.scope), select: ["id"] }))) {
          throw error
        }
        cause = error
      }
    }
    if (!random) {
      throw new ShortLinksError("TAKEN", "That code is taken. Try another.", { cause })
    }
    if (attempt >= 3) {
      throw new ShortLinksError("TAKEN", "No free code was found. Try again.", { cause })
    }
  }
}

async function get(config: Config, context: Context): Promise<{ link: ShortLink }> {
  const { linkId } = context.input as LinkInput
  const row = await requireLink(config, context, linkId)
  return { link: await presentTo(config, context, prefixer(config, context.request), row) }
}

/**
 * The links a caller manages, to one record or to anything, in the parts `list` asks for: those made in their
 * organization, and their own made outside any. An index serves each part, so the database doesn't read everyone's links
 * to find the caller's. A link can be in two parts.
 */
async function managedParts(
  config: Config,
  actor: Actor,
  owner: OwnerType | undefined,
  ref: SubjectRef | null
): Promise<Where[][]> {
  const orgId = actor.orgId ?? ""
  const inside: Where = { field: "orgId", value: orgId }
  const mine: Where = { field: "owner", value: ownerKey("user", actor.userId) }
  const made: Where = { field: "createdBy", value: actor.userId }
  // Whoever made it, a link made outside any organization is managed by its owner alone.
  const ownOutside: Where[] = [mine, { field: "orgId", value: "" }]
  if (orgId === "") {
    return owner === "org" ? [] : [ownOutside]
  }
  if (owner === "user") {
    return [[mine, inside], ownOutside]
  }
  const manager = await managesOrg(config, actor, orgId, ref)
  if (owner === "org") {
    return [[{ field: "owner", value: ownerKey("org", orgId) }, inside, ...(manager ? [] : [made])]]
  }
  // A manager sees every link made in the organization. Others see the ones they own or made.
  return manager ? [[inside], ownOutside] : [[mine, inside], [made, inside], ownOutside]
}

async function list(config: Config, context: Context): Promise<LinkPage> {
  const input = context.input as ListLinksInput
  if ((input.subjectType === undefined) !== (input.subjectId === undefined)) {
    throw new ShortLinksError("INVALID_INPUT", "Pass both `subjectType` and `subjectId` to list a record's links.")
  }
  const { actor } = context
  const ref = recordOf({ subjectType: input.subjectType ?? null, subjectId: input.subjectId ?? null })
  if (ref) {
    rulesOf(config, ref.subjectType)
  }
  const record: Where[] = ref
    ? [
        { field: "subjectType", value: ref.subjectType },
        { field: "subjectId", value: ref.subjectId }
      ]
    : []
  let parts: Where[][] = [[]]
  if (!context.trusted) {
    if (!actor) {
      throw new ShortLinksError("UNAUTHENTICATED", "Sign in to see your links.")
    }
    parts = await managedParts(config, actor, input.owner, ref)
    // A record's links also include the ones the server made for itself outside any organization, for people who could
    // make them. `canShare` is asked about each one below.
    const shareable = ref !== null && rulesFor(config, ref.subjectType)?.canShare !== undefined
    if (shareable && input.owner === undefined && (await context.subjects.canView(actor, ref))) {
      parts.push([{ field: "owner", value: appOwner }])
    }
  } else if (ref === null) {
    throw new ShortLinksError("INVALID_INPUT", "Server code without an actor lists one record's links at a time.")
  }
  const limit = input.limit ?? limits.linksPerPage
  const sort = input.sort ?? "createdAt"
  const isListed = async (row: LinkRow) =>
    row.owner !== appOwner || context.trusted || (actor && ref ? couldMake(config, actor, ref, row) : false)
  let after = input.cursor === undefined ? undefined : decodeCursor(input.cursor, sort)
  let rows: LinkRow[]
  let more: boolean
  // A cursor says when its link was made and how often it was opened, so it's never one the caller can't list. Links
  // they can't are read past until there's one they can.
  do {
    const page = await readPage(
      context.db,
      parts.map((part) => [...part, ...record]),
      { sort, after, limit }
    )
    const listed = await Promise.all(page.rows.map(isListed))
    rows = page.rows.filter((_, index) => listed[index])
    more = page.more
    after = page.rows.at(-1)
  } while (more && rows.length === 0)
  const prefix = prefixer(config, context.request)
  const codes = await mayHaveCodes(config, context, rows)
  const last = rows.at(-1)
  return {
    links: await Promise.all(rows.map(async (row, index) => present(prefix, row, codes[index]))),
    cursor: more && last ? encodeCursor(last, sort) : null
  }
}

const linkFields = ["target", "grantsView", "metadata", "enabled", "expiresAt"] as const satisfies readonly LinkField[]

/** What an update changes, by the names `update` takes. */
const changedIn = (changes: Partial<LinkRow>): LinkField[] =>
  linkFields.filter((field) => changes[field === "target" ? "url" : field] !== undefined)

/** Changes a link. An update that asks for what the link already has writes nothing, and tells nobody. */
async function update(config: Config, context: Context): Promise<{ link: ShortLink }> {
  const input = context.input as Parsed<UpdateLinkInput>
  const row = await requireLink(config, context, input.linkId)
  const onlySwitches = [input.target, input.grantsView, input.metadata, input.expiresAt].every(
    (value) => value === undefined
  )
  if (isPersonalKey(row) && context.source === "http" && !onlySwitches) {
    throw new ShortLinksError("FORBIDDEN", "Only the app's server can change this link, besides turning it on or off.")
  }
  const changes: Partial<LinkRow> = {}
  if (input.target !== undefined) {
    if (row.url === null) {
      throw new ShortLinksError("INVALID_INPUT", "Only links to a URL can change where they go.")
    }
    const { url: wanted } = input.target
    const url = wanted === row.url ? wanted : await checkUrl(config, context, wanted, row.orgId)
    if (url !== row.url) {
      changes.url = url
    }
  }
  if (input.grantsView === false && row.grantsView) {
    changes.grantsView = false
  }
  if (input.metadata !== undefined) {
    const data = await checkMetadata(context, rulesFor(config, row.subjectType), input.metadata)
    if (sortedJson(data) !== sortedJson(row.metadata)) {
      changes.metadata = data
    }
  }
  if (input.enabled !== undefined && input.enabled !== row.enabled) {
    changes.enabled = input.enabled
  }
  if (input.expiresAt !== undefined && !sameTime(input.expiresAt, row.expiresAt)) {
    checkExpiry(input.expiresAt)
    changes.expiresAt = input.expiresAt
    // A new token, so the old expiry's scheduled event does nothing.
    changes.expiryToken = input.expiresAt ? crypto.randomUUID() : null
  }
  const prefixes = prefixer(config, context.request)
  const changed = changedIn(changes)
  if (changed.length === 0) {
    return { link: await presentTo(config, context, prefixes, row) }
  }
  changes.updatedAt = context.now
  // A link that lets people see a record, turned back on or given longer, is checked again as if it were made now, so
  // someone who has since lost access to the record, or left its organization, can't reopen it. So is one whose
  // metadata changes, since that may let people do more.
  const reopens =
    changes.enabled === true || (changes.expiresAt !== undefined && isLater(changes.expiresAt, row.expiresAt))
  const next = { ...row, ...changes }
  const grantsAgain = reopens && next.grantsView && next.enabled
  const ref = recordOf(row)
  if (ref && (grantsAgain || changes.metadata !== undefined)) {
    await checkShare(context, rulesOf(config, ref.subjectType), ref, next)
    if (grantsAgain) {
      await checkGrant(context, ref, row)
    }
  }
  context.emit("link.updated", { link: await present(prefixes, next), changed })
  if (changes.expiryToken !== undefined) {
    scheduleExpiry(context, next)
  }
  const [updated] = await context.db.batch([
    { type: "update", model: linkModel, where: [{ field: "id", value: row.id }], update: changes }
  ])
  if (!updated) {
    throw missingLink()
  }
  return { link: await presentTo(config, context, prefixes, next) }
}

async function remove(config: Config, context: Context): Promise<void> {
  const { linkId } = context.input as LinkInput
  const row = await requireLink(config, context, linkId)
  context.emit("link.removed", { link: await present(prefixer(config, context.request), row) })
  const [removed] = await context.db.batch([
    { type: "deleteMany", model: linkModel, where: [{ field: "id", value: row.id }] }
  ])
  if (removed === 0) {
    throw missingLink()
  }
}

async function removeSubject(_config: Config, context: Context): Promise<{ removed: number }> {
  const { subjectType: type, subjectId: id } = context.input as LinkSubject
  // The event is written in the same batch as the delete, so neither happens without the other.
  context.emit("subject.removed", { subjectType: type, subjectId: id })
  const [removed] = await context.db.batch([
    {
      type: "deleteMany",
      model: linkModel,
      where: [
        { field: "subjectType", value: type },
        { field: "subjectId", value: id }
      ]
    }
  ])
  return { removed: typeof removed === "number" ? removed : 0 }
}

async function removeOwner(_config: Config, context: Context): Promise<{ removed: number }> {
  const { owner: who } = context.input as RemoveOwnerInput
  context.emit("owner.removed", { owner: { type: who.type, id: who.id } })
  const [removed] = await context.db.batch([
    { type: "deleteMany", model: linkModel, where: [{ field: "owner", value: ownerKey(who.type, who.id) }] }
  ])
  return { removed: typeof removed === "number" ? removed : 0 }
}

/** Removes the links made for someone, by their email address: every one, or those in one organization. */
async function removePerson(_config: Config, context: Context): Promise<{ removed: number }> {
  const { id, orgId } = context.input as RemovePersonInput
  context.emit("person.removed", orgId === undefined ? { id } : { id, orgId })
  const where: Where[] = [{ field: "forEmail", value: id }]
  if (orgId !== undefined) {
    where.push({ field: "orgId", value: orgId ?? "" })
  }
  const [removed] = await context.db.batch([{ type: "deleteMany", model: linkModel, where }])
  return { removed: typeof removed === "number" ? removed : 0 }
}

/** Whether a link this browser opened to a record is waiting for its visitor to sign in. */
async function needsSignIn(config: Config, context: Context): Promise<{ needsSignIn: boolean }> {
  const ref = context.input as LinkSubject
  rulesOf(config, ref.subjectType)
  const { actor, request } = context
  return { needsSignIn: request !== null && (await awaitsSignIn(config, { ...ref, actor, request }, context)) }
}

/**
 * The scope whose links a request's host opens: an organization's for its domain, `""` for the app's own host, or
 * `null` for a host that opens none. Every host opens the app's scope without `hosts`. The host is the request URL's,
 * without a trailing dot, so `acme.com.` is `acme.com`.
 */
async function hostScope(config: Config, request: Request, url: URL): Promise<string | null> {
  if (!config.hosts) {
    return ""
  }
  const host = await config.hosts.resolve({ hostname: url.hostname.replace(/\.$/, ""), request })
  if (host === "app") {
    return ""
  }
  return typeof host?.orgId === "string" && host.orgId !== "" ? host.orgId : null
}

/** What opening links keeps between requests: how many `link.notFound` events each host emitted this minute. */
interface Opener {
  allowNotFound: (host: string, now: Date) => boolean
}

/**
 * The link a host opens for a code: the one in the host's scope. A domain whose organization's codes don't have it also
 * opens the organization's own link with the app's code, such as one made before the domain was ready, so a domain
 * appearing never breaks a link, even one that sends visitors on to the record's new host. That second read happens
 * only on a miss, and finds nothing of another organization's or a member's.
 */
async function read(db: RouteContext["db"], code: string, scope: string): Promise<LinkRow | null> {
  const row = await db.findOne<LinkRow>({ model: linkModel, where: inScope(code, scope) })
  if (row || scope === "") {
    return row
  }
  return db.findOne<LinkRow>({ model: linkModel, where: orgsOwnInApp(code, scope) })
}

/**
 * Opens a link: one read of its code in the host's scope, and on an organization's domain a second only when the first
 * misses, then a temporary redirect, so a link turned off or changed takes effect at once. An organization's domain
 * opens the links in its scope, and its own with the app's codes, and the app's own host the ones in the app's scope. A
 * link that grants access adds its code and scope to the visitor's cookie, and one that anyone can use without signing
 * in gives a visitor an id as a guest, which tells them apart in what they write later. The click, and the events about
 * it, are written after the response, and only for `GET`.
 */
async function open(config: Config, opener: Opener, context: RouteContext<typeof shortLinkEvents>): Promise<Response> {
  const { request, params, db, now, emit } = context
  const wanted = params.code ?? ""
  const counted = request.method === "GET"
  const host = context.url.hostname.replace(/\.$/, "")
  // A host that opens no links, and a code another scope has, answer as a missing link does, so a host tells nothing
  // about the codes it doesn't open.
  const scope = await hostScope(config, request, context.url)
  if (scope === null) {
    return config.notFound({ request, code: wanted })
  }
  /** The missing link's answer, with `link.notFound`, which is the same whatever kept the code from opening. */
  const missing = () => {
    if (counted && opener.allowNotFound(host, now)) {
      const code = reportedCode(wanted)
      emit("link.notFound", { host, orgId: scope === "" ? null : scope, code, requestedAt: now })
    }
    return config.notFound({ request, code: wanted })
  }
  const row = isValidCode(wanted) ? await read(db, wanted, scope) : null
  if (!row || !isOpen(row, now)) {
    return missing()
  }
  let location = row.url
  if (location === null) {
    const { subjectType: type, subjectId: id } = row
    // A record link of a subject type the feature no longer has opens nothing.
    const rules = rulesFor(config, type)
    if (!rules || type === null || id === null) {
      return missing()
    }
    const path = await rules.url({ subjectType: type, subjectId: id, orgId: row.orgId === "" ? null : row.orgId })
    location = new URL(path, request.url).href
  }
  /** Emits `link.clicked` for the opens `events.clickRate` samples. */
  const clicked = (click: ClickRecord) => {
    if (sampled(config.events)) {
      emit("link.clicked", { ...click, sampleRate: config.events.clickRate })
    }
  }
  const headers = new Headers({
    location: await withSource(config, row, location),
    "cache-control": "private, no-store"
  })
  let outcome: ClickRecord["outcome"] = "opened"
  if (row.grantsView) {
    const there =
      config.hosts && !reachesHost(request.url, location, config.cookie.domain)
        ? await onward(config, config.hosts, row, location, request)
        : null
    if (there !== null) {
      if (counted) {
        clicked(clickOf(row, request, host, now, { outcome: "hopped", forwardedTo: new URL(there).host }))
      }
      return new Response(null, { status: 302, headers: { location: there, "cache-control": "private, no-store" } })
    }
    outcome = "granted"
    const entry = { code: row.code, scope: row.scope }
    // A visitor whose cookie already holds the link was given access before.
    const fresh = !grantEntries(request, config.cookie.name).some((held) => grantKey(held) === grantKey(entry))
    headers.append("set-cookie", grantCookie(request, config.cookie, entry))
    if (row.forEmail === null && !row.signIn) {
      headers.append("set-cookie", guestCookie(request, { domain: config.cookie.domain }))
    }
    const event = counted && fresh ? grant(row, host, now) : null
    if (event) {
      emit("link.granted", event)
    }
  }
  if (counted) {
    const click = clickOf(row, request, host, now, { outcome, forwardedTo: null })
    clicked(click)
    context.waitUntil(countClick(config, context, row, click))
  }
  return new Response(null, { status: 302, headers })
}

/**
 * Counts a click and writes its row, in one batch with the events the open emitted, then emits `link.milestone` for each milestone the
 * count passed. Each count comes back from one click's increment alone, so each milestone is emitted once, however
 * many clicks land at the same moment.
 */
async function countClick(
  config: Config,
  context: RouteContext<typeof shortLinkEvents>,
  row: LinkRow,
  click: ClickRecord
): Promise<void> {
  // The counter's increment comes first, so its result, the new count, is the batch's first.
  const { clickedAt, host, country, referrer, outcome } = click
  // Only opens that count reach here, never one that sent the visitor on to another host.
  const kept: Click = { clickedAt, host, country, referrer, outcome: outcome === "granted" ? "granted" : "opened" }
  const [counted] = await context.db.batch(clickWrites(row.id, [kept], clickedAt))
  const updated = counted as LinkRow | null
  if (!updated) {
    return
  }
  const reached = passed(config.events, updated.clicks - 1, updated.clicks)
  if (reached.length > 0) {
    const link = await present(prefixer(config, context.request), updated)
    for (const clicks of reached) {
      context.emit("link.milestone", { link, clicks })
    }
  }
}

/**
 * Where a link that grants access opens instead, when the cookie set on the request's host wouldn't reach the record:
 * where it does, which is never this host, and the click counts there. A link in the app's scope opens on the app's own
 * host, or else on the record's host. A link in an organization's scope opens on the host `hosts.origin` gives the
 * organization, when the cookie reaches the record from there, and `null` says it opens where it is.
 */
async function onward(
  config: Config,
  hosts: NonNullable<Config["hosts"]>,
  row: LinkRow,
  location: string,
  request: Request
): Promise<string | null> {
  const code = encodeURIComponent(row.code)
  if (row.scope === "") {
    const app = `${hosts.baseUrl}${config.path}`
    return reachesHost(app, location, config.cookie.domain)
      ? `${app}/${code}`
      : new URL(`${config.path}/${code}`, location).href
  }
  const value = hosts.origin ? await hosts.origin({ orgId: row.scope }) : null
  if (value === null) {
    return null
  }
  const there = `${originOf(value)}${config.path}/${code}`
  const elsewhere = new URL(there).host !== new URL(request.url).host
  return elsewhere && reachesHost(there, location, config.cookie.domain) ? there : null
}

/**
 * The address a link redirects to, with its code in `source.param`, so the page knows which link opened it. Links that
 * grant access carry it only with `source.grants`, since their code is all it takes to see the record, and ones for a
 * person who doesn't sign in never do, since theirs is all it takes to be that person. Links to web
 * addresses carry it only where `source.urls` allows, and only to http and https ones. The rest of the query stays as
 * it was written, since servers differ in how they read `+`, `;` and bare names.
 */
async function withSource(config: Config, row: LinkRow, location: string): Promise<string> {
  const { source } = config
  if (!source || isPersonalKey(row) || (row.grantsView && source.grants !== true)) {
    return location
  }
  const url = new URL(location)
  if (row.url !== null) {
    const allowed =
      (url.protocol === "https:" || url.protocol === "http:") &&
      (typeof source.urls === "function"
        ? (await source.urls({ url: new URL(location) })) === true
        : source.urls === true)
    if (!allowed) {
      return location
    }
  }
  const kept = url.search
    .slice(1)
    .split("&")
    .filter((pair) => pair !== "" && pair.split("=")[0] !== source.param)
  url.search = [...kept, `${source.param}=${encodeURIComponent(row.code)}`].join("&")
  return url.href
}

/** A counted click as its row keeps it. */
type Click = Pick<ClickRow, "clickedAt" | "host" | "country" | "referrer" | "outcome">

/**
 * Records counted clicks on a link, in one batch: its counter and last click, then a row per click, so the counter and
 * the rows always agree. The adapter splits the rows into statements under the database's limit of bound parameters.
 */
function clickWrites(linkId: string, clicks: readonly Click[], lastClickedAt: Date): WriteOperation[] {
  const rows: ClickRow[] = clicks.map((click) => ({
    id: crypto.randomUUID(),
    linkId,
    ...click,
    slot: slotOf(click.clickedAt)
  }))
  return [
    {
      type: "incrementOne",
      model: linkModel,
      where: [{ field: "id", value: linkId }],
      increment: { clicks: clicks.length },
      set: { lastClickedAt }
    },
    { type: "createMany", model: clickModel, data: rows }
  ]
}

/** A link's clicks on each day of a range, in the range's time zone, in one query. */
async function clicksByDay(config: Config, context: Context): Promise<ClicksByDay> {
  const input = context.input as ClicksByDayInput
  const row = await requireLink(config, context, input.linkId)
  const range = rangeOf(input)
  // Each 15-minute slot falls on one day in every zone, so the slots' counts add up to each day's.
  const groups = await context.db.countGroups({
    model: clickModel,
    where: [{ field: "linkId", value: row.id }, ...within(range)],
    groupBy: ["slot"]
  })
  const counts = new Map(range.dates.map((date) => [date, 0]))
  for (const { group, count } of groups) {
    const date = range.zone.dateOf(new Date(group.slot as Date).getTime())
    const current = counts.get(date)
    if (current !== undefined) {
      counts.set(date, current + count)
    }
  }
  const days = [...counts].map(([date, clicks]) => ({ date, clicks }))
  return { days, total: days.reduce((sum, day) => sum + day.clicks, 0) }
}

/** Clicks in a range of days. */
function within(range: { start: Date; end: Date }): Where[] {
  return [
    { field: "slot", operator: "gte", value: range.start },
    { field: "slot", operator: "lt", value: range.end }
  ]
}

/**
 * Links' clicks over a range of days: one read for the links and one count, each 90 links to a query. Links the caller
 * doesn't manage, and ids of no link, are left out, so they look alike.
 */
async function clickTotals(config: Config, context: Context): Promise<ClickTotals> {
  const input = context.input as ClickTotalsInput
  if (!context.actor && !context.trusted) {
    throw new ShortLinksError("UNAUTHENTICATED", "Sign in to see your links.")
  }
  const range = rangeOf(input)
  const ids = [...new Set(input.linkIds)]
  const byId = await managedLinks(config, context, ids)
  const counted = await Promise.all(
    chunks([...byId.keys()]).map(async (list) =>
      context.db.countGroups({
        model: clickModel,
        where: [{ field: "linkId", operator: "in", value: list }, ...within(range)],
        groupBy: ["linkId"]
      })
    )
  )
  const clicksOf = new Map(counted.flat().map(({ group, count }) => [group.linkId as string, count]))
  const links = ids.flatMap((id) => (byId.has(id) ? [{ id, clicks: clicksOf.get(id) ?? 0 }] : []))
  return { links, total: links.reduce((sum, link) => sum + link.clicks, 0) }
}

/** The links of these ids that the caller manages, by id, in one read for each 90. */
async function managedLinks(config: Config, context: Context, ids: readonly string[]): Promise<Map<string, LinkRow>> {
  const read = await Promise.all(
    chunks([...ids]).map(async (list) =>
      context.db.findMany<LinkRow>({ model: linkModel, where: [{ field: "id", operator: "in", value: list }] })
    )
  )
  const rows = read.flat()
  const managed = await Promise.all(rows.map(async (row) => manages(config, context, row)))
  return new Map(rows.filter((_, index) => managed[index]).map((row) => [row.id, row]))
}

/**
 * Links' clicks over a range of days by host, country, referring site or outcome: one read for the links and one count,
 * each 90 links to a query. Links the caller doesn't manage, and ids of no link, are left out, so they look alike.
 */
async function clicksBy(config: Config, context: Context): Promise<ClicksBy> {
  const input = context.input as ClicksByInput
  if (!context.actor && !context.trusted) {
    throw new ShortLinksError("UNAUTHENTICATED", "Sign in to see your links.")
  }
  const range = rangeOf(input)
  const by: ClickDimension = input.by
  const byId = await managedLinks(config, context, [...new Set(input.linkIds)])
  const counted = await Promise.all(
    chunks([...byId.keys()]).map(async (list) =>
      context.db.countGroups({
        model: clickModel,
        where: [{ field: "linkId", operator: "in", value: list }, ...within(range)],
        groupBy: [by]
      })
    )
  )
  const clicksOf = new Map<string | null, number>()
  for (const { group, count } of counted.flat()) {
    const value = (group[by] as string | null | undefined) ?? null
    clicksOf.set(value, (clicksOf.get(value) ?? 0) + count)
  }
  const values = [...clicksOf]
    .map(([value, clicks]) => ({ value, clicks }))
    .sort((a, b) => b.clicks - a.clicks || order(a.value, b.value))
  return {
    values: values.slice(0, input.limit ?? limits.clickValues),
    total: values.reduce((sum, value) => sum + value.clicks, 0)
  }
}

/** Values in alphabetical order, with `null` last, so ties come back the same way each time. */
function order(a: string | null, b: string | null): number {
  if (a === null || b === null) {
    return (a === null ? 1 : 0) - (b === null ? 1 : 0)
  }
  return a.localeCompare(b, "en")
}

/**
 * Records clicks at given times, such as a demo's history, keeping the counter and last click in step with them. It's
 * for trusted server code, so it trusts the times it's given, as long as none is later than now.
 */
async function recordClicks(config: Config, context: Context): Promise<{ link: ShortLink }> {
  const input = context.input as LinkInput & { clicks: (Omit<RecordedClick, "at"> & { at: Date })[] }
  const row = await requireLink(config, context, input.linkId)
  const times = input.clicks.map((click) => click.at.getTime())
  const latest = Math.max(...times)
  if (latest > context.now.getTime()) {
    throw new ShortLinksError("INVALID_INPUT", "Clicks can't be recorded later than now.")
  }
  // Clicks per day need offsets that change only at a slot's edge, as every zone's have since 2011.
  if (Math.min(...times) < Date.parse(`${dayLimits.first}T00:00:00Z`)) {
    throw new ShortLinksError("INVALID_INPUT", `Clicks can be recorded from ${dayLimits.first} on.`)
  }
  const lastClickedAt = new Date(Math.max(latest, row.lastClickedAt?.getTime() ?? latest))
  const clicks = input.clicks.map((click): Click => ({
    clickedAt: click.at,
    host: click.host?.toLowerCase() ?? null,
    country: click.country ?? null,
    referrer: click.referrer === undefined ? null : siteOf(click.referrer),
    outcome: row.grantsView ? "granted" : "opened"
  }))
  const writes = clickWrites(row.id, clicks, lastClickedAt)
  let updated: unknown
  try {
    const written = await context.db.batch(writes)
    updated = written[0]
  } catch (error) {
    // A link removed since it was read fails the click rows' foreign key, and the batch rolls back.
    if (!(await context.db.findOne({ model: linkModel, where: [{ field: "id", value: row.id }], select: ["id"] }))) {
      throw missingLink()
    }
    throw error
  }
  if (!updated || typeof updated !== "object") {
    // Without enforced foreign keys, the batch wrote the rows of a link removed since it was read. They go again.
    const ids = writes.flatMap((write) => (write.type === "createMany" ? write.data.map((data) => data.id) : []))
    await context.db.batch(
      chunks(ids).map((list) => ({
        type: "deleteMany" as const,
        model: clickModel,
        where: [{ field: "id", operator: "in" as const, value: list }]
      }))
    )
    throw missingLink()
  }
  return { link: await present(prefixer(config, context.request), updated as LinkRow, context.trusted) }
}

/**
 * Short links to the app's records or to any URL, owned by a user or an organization, with click counts. A link to a
 * record can let people see it: anyone who has the link, people who sign in, or the one person it was made for.
 */
export function shortLinks<const Options extends ShortLinksOptions>(options: Options = {} as Options) {
  type SubjectType = SubjectTypeOf<Options>
  const config = resolve(options)
  const opener: Opener = { allowNotFound: perMinuteLimit(config.events.notFoundPerMinute) }
  // `serverOnly` keeps its literal type, so the browser client leaves server-only actions out.
  const action = <Input, Output, ServerOnly extends boolean = false>(
    schema: StandardSchemaV1,
    run: (config: Config, context: Context) => Promise<Output>,
    serverOnly?: ServerOnly
  ) =>
    defineAction<StandardSchemaV1<Input, Input>, Output, ServerOnly>({
      input: schema as StandardSchemaV1<Input, Input>,
      serverOnly,
      handler: async (context) => run(config, context)
    })
  return defineFeature({
    id: "shortLinks",
    schema: shortLinksSchema,
    usesSubjects: Object.keys(config.subjects),
    options,
    http: shortLinksHttp,
    routes: {
      /**
       * Opens a link, which sends whoever follows it to where it goes.
       *
       * It needs no sign-in, and counts as a click, but not with `HEAD`. The app chooses its path. With domains of
       * their own, each organization has its own codes there.
       */
      open: defineRoute({
        path: `${config.path}/:code`,
        method: "GET",
        docs: {
          params: { code: { description: "The link's code, in capitals or not." } },
          answers: {
            302: {
              description: "The link opened.",
              headers: {
                Location: "Where the link goes, or the same link on another host, which can give access to its record.",
                "Set-Cookie":
                  "For a link that lets people see its record: that this browser opened it, and for someone without an account, who they are."
              }
            },
            404: {
              description:
                "The link doesn't exist, is turned off or has expired. The answer doesn't say which, and the app can answer in its own way.",
              body: { type: "text/plain" }
            }
          }
        },
        handler: async (context) => open(config, opener, context)
      })
    },
    // Scheduled expiries are short links' own events, delivered by later `app.deliverEvents()` runs.
    on: {
      shortLinks: {
        "expiry.scheduled": ({ data }, context) => expire(config, context, data)
      } satisfies EventHandlers<ShortLinksEventData, typeof shortLinkEvents>
    },
    grants: grantsFor(config),
    actions: {
      /**
       * Lists the links the caller manages, or the ones to one record, newest or most opened first.
       *
       * Those are the ones made in their current organization that they manage, and their own made outside any. One
       * record's also include the app's own, when the caller could have made them, so a page can hold fewer than
       * `limit`.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws INVALID_INPUT Only one of `subjectType` and `subjectId` was sent, links can't point to that type of record,
       * or the `cursor` isn't valid or is from another `sort`.
       */
      list: action<ListLinksInput<SubjectType>, LinkPage>(inputs.list, list),
      /**
       * Makes a link to a URL or to one of the app's records.
       *
       * A link to a record can also let people see it, which `for` and `signIn` narrow to one person or to people who
       * sign in. That can't be turned on later.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't share the record that way, or can't make links to URLs for their
       * organization. Or they sent what only the app's server can: a URL in an app that doesn't check them, `metadata`
       * the app has no schema for, or `for` without `signIn`.
       * @throws NOT_FOUND The record doesn't exist, or the caller can't see it.
       * @throws INVALID_INPUT The app doesn't take the URL or the `metadata`, links can't point to that type of record
       * or can't let people see it, `expiresAt` has passed, or two fields don't go together.
       * @throws TAKEN Another link has the `code`, or none was free.
       */
      create: action<CreateLinkInput<SubjectType>, { link: NewShortLink }>(inputs.create, create),
      /**
       * Reads a link, with how often it was opened.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The link doesn't exist, or the caller can't manage it.
       */
      get: action<LinkInput, { link: ShortLink }>(inputs.link, get),
      /**
       * Changes where a link goes, what it lets people do, when it expires, or whether it opens.
       *
       * Only the fields that are sent change, for everyone who has the link, from their next request on.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't share the record that way. Or only the app's server can make the change: to
       * another URL in an app that doesn't check them, to `metadata` the app has no schema for, or to a link made `for`
       * someone who doesn't sign in, besides `enabled`.
       * @throws NOT_FOUND The link doesn't exist, or the caller can't manage it. Or its record doesn't, or the caller
       * can no longer see it.
       * @throws INVALID_INPUT The app doesn't take the URL or the `metadata`, a link to a record was given a `target`,
       * `expiresAt` has passed, or the link can no longer let people see its record.
       */
      update: action<UpdateLinkInput, { link: ShortLink }>(inputs.update, update),
      /**
       * Removes a link and its clicks. Its code is free again.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The link doesn't exist, or the caller can't manage it.
       */
      remove: action<LinkInput, void>(inputs.link, remove),
      removeSubject: action<LinkSubject<SubjectType>, { removed: number }, true>(inputs.subject, removeSubject, true),
      removeOwner: action<RemoveOwnerInput, { removed: number }, true>(inputs.removeOwner, removeOwner, true),
      removePerson: action<RemovePersonInput, { removed: number }, true>(inputs.removePerson, removePerson, true),
      /**
       * Says whether a link this browser opened to a record is waiting for its visitor to sign in.
       *
       * A page that can't show the record can then ask them to. For someone who has signed in with an account, `true`
       * means that the link is for another person, or that nobody checked that their email address is theirs.
       * @throws INVALID_INPUT Links can't point to that type of record.
       */
      needsSignIn: action<LinkSubject<SubjectType>, { needsSignIn: boolean }>(inputs.subject, needsSignIn),
      /**
       * Counts a link's clicks on each day of a range.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The link doesn't exist, or the caller can't manage it.
       * @throws INVALID_INPUT The range isn't 1 to 366 days from 2011 on, or there's no such time zone.
       */
      clicksByDay: action<ClicksByDayInput, ClicksByDay>(inputs.clicksByDay, clicksByDay),
      /**
       * Counts the clicks of each of several links over a range of days.
       *
       * Links that don't exist, or that the caller can't manage, are left out.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws INVALID_INPUT The range isn't 1 to 366 days from 2011 on, or there's no such time zone.
       */
      clickTotals: action<ClickTotalsInput, ClickTotals>(inputs.clickTotals, clickTotals),
      /**
       * Counts the clicks of several links together over a range of days, by host, country, referring site or outcome.
       *
       * Links that don't exist, or that the caller can't manage, are left out.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws INVALID_INPUT The range isn't 1 to 366 days from 2011 on, or there's no such time zone.
       */
      clicksBy: action<ClicksByInput, ClicksBy>(inputs.clicksBy, clicksBy),
      recordClicks: action<RecordClicksInput, { link: ShortLink }, true>(inputs.recordClicks, recordClicks, true)
    }
  })
}

/** The short links feature as `shortLinks()` returns it. */
export type ShortLinksFeature<Options extends ShortLinksOptions = ShortLinksOptions> = ReturnType<
  typeof shortLinks<Options>
>
