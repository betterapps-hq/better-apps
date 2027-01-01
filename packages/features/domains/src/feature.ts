import {
  type ManagedFeature,
  type BetterAppsFeature,
  type DeploymentProvider,
  setupFeature,
  maxIdLength,
  type ActionContext,
  type Actor,
  type DatabaseAdapter,
  type EventHandlers,
  type WriteOperation
} from "better-apps"
import { z } from "zod"
import { announce, hasPrimary, removeDomain, runCheck, scheduleCheck, scheduledCheck } from "./checking.js"
import { checkCooldownMs, nextCheckAt, ownershipRecord, proveError, unchecked } from "./checks.js"
import { limits, resolve, type Config } from "./config.js"
import { DomainsError } from "./errors.js"
import { domainEvents, type DomainsEventData } from "./events.js"
import {
  customHostnameProblem,
  labelProblem,
  maxHostnameLength,
  normalizeHostname,
  normalizeLabel
} from "./hostname.js"
import { domainsHttp } from "./http.js"
import { measured } from "./measured.js"
import type { AddDomainInput, DomainInput, DomainsOptions, ListDomainsInput, SetPrimaryInput } from "./options.js"
import type { HostnameProvider } from "./provider.js"
import { publicOrg, summary, toDomain, type Domain } from "./rows.js"
import { domainModel, domainsSchema, type DomainKind, type DomainRow, type DomainStatus } from "./schema.js"

const { defineAction, defineFeature } = setupFeature({ events: domainEvents })

export { limits } from "./config.js"
export type { Domain } from "./rows.js"

/** What `list` returns: an organization's domains and everything a settings screen needs to manage them. */
export interface DomainList {
  /** In the order they were added. */
  domains: Domain[]
  /** Whether the caller can add, check and remove domains and choose the primary one. */
  canManage: boolean
  /** The zone subdomains go under, or `null` when the app doesn't offer them. */
  subdomainZone: string | null
  /** Whether the app offers custom domains. */
  customDomains: boolean
  /** How many domains of both kinds one organization can have. */
  maxPerOrg: number
}

/** What `lookup` returns for a hostname a domain holds. */
export interface HostnameMatch {
  domainId: string
  /** The organization, or `null` in an app without organizations. */
  orgId: string | null
  hostname: string
  kind: DomainKind
  status: DomainStatus
  /** Whether the domain is `active`, so the app can serve it. */
  verified: boolean
  primary: boolean
}

/** What the actions receive. A `trusted` call names the organization in the input and skips `canManage`. */
type Context = ActionContext<unknown, typeof domainEvents>

/** The organization a call acts on, and the actor, or `null` for trusted server code. */
function orgOf(context: Context, input: { orgId?: string | null | undefined }): { orgId: string; actor: Actor | null } {
  if (context.trusted) {
    return { orgId: input.orgId ?? "", actor: null }
  }
  const { actor } = context
  if (!actor) {
    throw new DomainsError("UNAUTHENTICATED", "Sign in to see domains.")
  }
  const orgId = actor.orgId ?? ""
  if (input.orgId !== undefined) {
    throw new DomainsError("INVALID_INPUT", "Leave out orgId. It's always the caller's own organization.")
  }
  return { orgId, actor }
}

/** The organization a manager acts on, or the error that says why the caller can't manage its domains. */
async function managedOrg(config: Config, context: Context, input: { orgId?: string | null | undefined }) {
  const { orgId, actor } = orgOf(context, input)
  if (actor && !(await config.canManage({ actor, orgId: publicOrg(orgId) }))) {
    throw new DomainsError("FORBIDDEN", "Only the organization's admins can change its domains.")
  }
  return orgId
}

const missing = "That domain doesn't exist."

async function requireDomain(db: DatabaseAdapter, orgId: string, domainId: string): Promise<DomainRow> {
  const row = await db.findOne<DomainRow>({
    model: domainModel,
    where: [
      { field: "id", value: domainId },
      { field: "orgId", value: orgId }
    ]
  })
  if (!row) {
    throw new DomainsError("NOT_FOUND", missing)
  }
  return row
}

/** The organization, which only server code without an actor names. */
const orgInput = z.string().max(maxIdLength).nullable().optional().meta({ serverOnly: true })
const domainId = z.string().min(1).max(maxIdLength)

interface Inputs {
  list: z.ZodType<ListDomainsInput | undefined, ListDomainsInput | undefined>
  add: z.ZodType<AddDomainInput, AddDomainInput>
  domain: z.ZodType<DomainInput, DomainInput>
  setPrimary: z.ZodType<SetPrimaryInput, SetPrimaryInput>
  lookup: z.ZodType<{ hostname: string }, { hostname: string }>
  org: z.ZodType<{ orgId: string | null }, { orgId: string | null }>
}

const inputs: Inputs = {
  list: z.strictObject({ orgId: orgInput }).optional(),
  add: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("subdomain"), label: z.string().max(100), orgId: orgInput }),
    z.strictObject({ kind: z.literal("custom"), hostname: z.string().max(maxHostnameLength + 50), orgId: orgInput })
  ]),
  domain: z.strictObject({ domainId, orgId: orgInput }),
  setPrimary: z.strictObject({ domainId, primary: z.boolean(), orgId: orgInput }),
  lookup: z.object({ hostname: z.string().max(maxHostnameLength + 50) }),
  org: z.object({ orgId: z.string().max(maxIdLength).nullable() })
}

async function list(config: Config, context: Context, input: ListDomainsInput) {
  const { orgId, actor } = orgOf(context, input)
  const rows = await context.db.findMany<DomainRow>({
    model: domainModel,
    where: [{ field: "orgId", value: orgId }],
    sortBy: [
      { field: "createdAt", direction: "asc" },
      { field: "id", direction: "asc" }
    ],
    limit: limits.maxPerOrgCap
  })
  return {
    domains: rows.map(toDomain),
    canManage: actor === null || (await config.canManage({ actor, orgId: publicOrg(orgId) })),
    subdomainZone: config.subdomains?.zone ?? null,
    customDomains: config.provider !== null,
    maxPerOrg: config.maxPerOrg
  } satisfies DomainList
}

/** Whether it's where the app itself answers. Somebody who adds a domain is on a page of the app. */
const isAppHost = (hostname: string, { request }: Pick<Context, "request">): boolean =>
  request !== null && normalizeHostname(new URL(request.url).hostname) === hostname

/** Checks a requested hostname against the rules, returning it normalized. */
function hostnameFor(config: Config, context: Pick<Context, "request">, input: AddDomainInput): string {
  if (input.kind === "subdomain") {
    const { subdomains } = config
    if (!subdomains) {
      throw new DomainsError("INVALID_INPUT", "This app doesn't offer subdomains.")
    }
    const label = normalizeLabel(input.label)
    const problem = labelProblem(label, subdomains)
    if (problem) {
      throw new DomainsError("INVALID_INPUT", problem)
    }
    const hostname = `${label}.${subdomains.zone}`
    if (isAppHost(hostname, context)) {
      throw new DomainsError("INVALID_INPUT", "That subdomain is reserved.")
    }
    return hostname
  }
  if (!config.provider) {
    throw new DomainsError("INVALID_INPUT", "This app doesn't offer custom domains.")
  }
  const hostname = normalizeHostname(input.hostname)
  if (hostname === null) {
    throw new DomainsError("INVALID_INPUT", "Enter a domain such as links.example.com, without a path or port.")
  }
  const problem = customHostnameProblem(hostname, config.subdomains?.zone ?? null, config.provider.zone ?? null)
  if (problem) {
    throw new DomainsError("INVALID_INPUT", problem)
  }
  if (isAppHost(hostname, context)) {
    throw new DomainsError("INVALID_INPUT", "That's this app's own domain.")
  }
  return hostname
}

/** The lowest place none of `taken` holds: at most the number taken, so below a limit they're fewer than. */
function freePlace(taken: readonly number[]): number {
  const held = new Set(taken)
  let place = 0
  while (held.has(place)) {
    place += 1
  }
  return place
}

/**
 * Where a new domain goes among its organization's domains, or the error that says the organization has as many as it
 * can. Each place is unique in the organization and below its limit, so adds that run at once can't pass the limit:
 * the database refuses a second domain in a place.
 */
async function placeOf(config: Config, db: DatabaseAdapter, orgId: string, kind: DomainKind) {
  const rows = await db.findMany<DomainRow>({
    model: domainModel,
    where: [{ field: "orgId", value: orgId }],
    limit: limits.maxPerOrgCap
  })
  if (rows.length >= config.maxPerOrg) {
    throw new DomainsError("LIMIT_EXCEEDED", `An organization can have up to ${config.maxPerOrg} domains.`)
  }
  const sameKind = rows.filter((row) => row.kind === kind)
  const perKind = kind === "subdomain" ? (config.subdomains?.maxPerOrg ?? 0) : null
  if (perKind !== null && sameKind.length >= perKind) {
    throw new DomainsError(
      "LIMIT_EXCEEDED",
      perKind === 1
        ? "An organization can have one subdomain. Remove it to choose another."
        : `An organization can have up to ${perKind} subdomains.`
    )
  }
  return { slot: freePlace(rows.map((row) => row.slot)), kindSlot: freePlace(sameKind.map((row) => row.kindSlot)) }
}

/**
 * Why a hostname can't be added, or `null`: the organization already added it, or another holds the subdomain. A custom
 * domain another organization added doesn't stop it, since the one that proves it owns the hostname takes it.
 */
async function conflictOf(db: DatabaseAdapter, orgId: string, hostname: string, kind: DomainKind) {
  const own = await db.findOne({
    model: domainModel,
    where: [
      { field: "orgId", value: orgId },
      { field: "hostname", value: hostname }
    ]
  })
  if (own) {
    return "Your organization already added that domain."
  }
  if (kind === "subdomain") {
    const holder = await db.findOne({ model: domainModel, where: [{ field: "claimedHostname", value: hostname }] })
    if (holder) {
      return "That subdomain is taken."
    }
  }
  return null
}

/** A domain before it has its places among its organization's domains. */
type NewDomain = Omit<DomainRow, "slot" | "kindSlot" | "primaryOf">

/**
 * Writes a new domain in a free place, with its events, answering `TAKEN` when another add of the hostname got there
 * first. One that works at once becomes the primary one when the organization has none. When another add took a place
 * first, it looks again, up to three tries.
 */
async function insert(config: Config, context: Context, row: NewDomain): Promise<DomainRow> {
  const { db } = context
  for (let attempt = 1; ; attempt += 1) {
    const place = await placeOf(config, db, row.orgId, row.kind)
    const conflict = await conflictOf(db, row.orgId, row.hostname, row.kind)
    if (conflict) {
      throw new DomainsError("TAKEN", conflict)
    }
    const takesPrimary = row.status === "active" && !(await hasPrimary(db, row.orgId))
    const data: DomainRow = { ...row, ...place, primaryOf: takesPrimary ? row.orgId : null }
    // A create either commits with its events or fails without them, so each try emits them again. A custom domain's
    // first scheduled check is written with it, so it's never left without one.
    context.emit("domain.added", { domain: summary(data) })
    if (takesPrimary) {
      context.emit("domain.primary.changed", { orgId: publicOrg(row.orgId), domain: summary(data) })
    }
    if (data.checkToken !== null && data.nextCheckAt !== null) {
      scheduleCheck(context, { domainId: data.id, token: data.checkToken }, data.nextCheckAt)
    }
    try {
      const [created] = await db.batch([{ type: "create", model: domainModel, data }])
      return created as DomainRow
    } catch (caught) {
      const taken = await conflictOf(db, row.orgId, row.hostname, row.kind)
      if (taken) {
        throw new DomainsError("TAKEN", taken, { cause: caught })
      }
      if (attempt >= 3) {
        throw caught
      }
    }
  }
}

/** A custom domain's ownership token: random, so only someone who can add records for the hostname can prove it. */
const ownershipToken = () => crypto.randomUUID().replaceAll("-", "")

async function get(context: Context, input: DomainInput): Promise<Domain> {
  const { orgId } = orgOf(context, input)
  return toDomain(await requireDomain(context.db, orgId, input.domainId))
}

async function add(config: Config, context: Context, input: AddDomainInput): Promise<Domain> {
  const orgId = await managedOrg(config, context, input)
  const { now } = context
  const hostname = hostnameFor(config, context, input)
  const id = crypto.randomUUID()
  const createdBy = context.author?.type === "user" ? context.author.userId : null
  const base = { id, orgId, hostname, kind: input.kind, attempts: 0, createdAt: now, createdBy }
  if (input.kind === "subdomain") {
    const row: NewDomain = {
      ...base,
      claimedHostname: hostname,
      ownershipToken: null,
      status: "active",
      certificate: "active",
      records: [],
      providerId: null,
      releasingAt: null,
      error: null,
      checkToken: null,
      checkingSince: null,
      nextCheckAt: null,
      lastCheckedAt: null,
      verifiedAt: now
    }
    return toDomain(await insert(config, context, row))
  }
  const provider = config.provider as HostnameProvider
  const ownership = ownershipRecord(config.ownershipLabel, hostname, ownershipToken())
  // Nothing is checked yet: the ownership record's token is new, so no DNS holds it.
  const row: NewDomain = {
    ...base,
    claimedHostname: null,
    ownershipToken: ownership.value,
    status: "pending",
    certificate: "pending",
    records: unchecked([...provider.routing(hostname), ownership]),
    providerId: null,
    releasingAt: null,
    error: proveError(ownership.name),
    checkToken: crypto.randomUUID(),
    checkingSince: now,
    nextCheckAt: nextCheckAt(0, now),
    lastCheckedAt: null,
    verifiedAt: null
  }
  return toDomain(await insert(config, context, row))
}

async function check(config: Config, context: Context, input: DomainInput): Promise<Domain> {
  const orgId = await managedOrg(config, context, input)
  const { db, now } = context
  const row = await requireDomain(db, orgId, input.domainId)
  if (row.kind === "subdomain") {
    return toDomain(row)
  }
  const waitMs = row.lastCheckedAt ? row.lastCheckedAt.getTime() + checkCooldownMs - now.getTime() : 0
  if (waitMs > 0) {
    throw new DomainsError("RATE_LIMITED", "This domain was checked a moment ago. Try again in a few seconds.", {
      retryAfter: waitMs / 1000
    })
  }
  if (!config.provider) {
    throw new DomainsError("INVALID_INPUT", "This app doesn't offer custom domains anymore.")
  }
  // Checking now starts the schedule over, so an older schedule's next event stops.
  const saved = await runCheck(
    config,
    context,
    row,
    now,
    { attempts: 0, checkingSince: now, token: crypto.randomUUID(), waits: false },
    []
  )
  if (saved) {
    return toDomain(saved)
  }
  return toDomain(await requireDomain(db, orgId, row.id))
}

async function remove(config: Config, context: Context, input: DomainInput): Promise<void> {
  const orgId = await managedOrg(config, context, input)
  const row = await requireDomain(context.db, orgId, input.domainId)
  if (!(await removeDomain(config, context, row))) {
    throw new DomainsError("NOT_FOUND", missing)
  }
}

async function removeAll(config: Config, context: Context, input: { orgId: string | null }) {
  const rows = await context.db.findMany<DomainRow>({
    model: domainModel,
    where: [{ field: "orgId", value: input.orgId ?? "" }],
    limit: limits.maxPerOrgCap
  })
  let removed = 0
  for (const row of rows) {
    if (await removeDomain(config, context, row)) {
      removed += 1
    }
  }
  return { removed }
}

async function setPrimary(config: Config, context: Context, input: SetPrimaryInput): Promise<Domain> {
  const orgId = await managedOrg(config, context, input)
  const { db } = context
  const clear = {
    type: "updateMany",
    model: domainModel,
    where: [{ field: "primaryOf", value: orgId }],
    update: { primaryOf: null }
  } satisfies WriteOperation
  const cleared = [["domain.primary.changed", { orgId: publicOrg(orgId), domain: null }] as const]
  const row = await requireDomain(db, orgId, input.domainId)
  if ((row.primaryOf !== null) === input.primary) {
    return toDomain(row)
  }
  if (!input.primary) {
    // Only while it's still the primary one, so another domain that just took its place keeps it.
    const [count] = await db.batch([{ ...clear, where: [...clear.where, { field: "id", value: row.id }] }])
    await announce(context, (count as number) > 0 ? cleared : [])
    return toDomain({ ...row, primaryOf: null })
  }
  if (row.status !== "active") {
    throw new DomainsError("CONFLICT", "Only a domain that’s ready can be primary.")
  }
  let results: unknown[]
  try {
    results = await db.batch([
      clear,
      {
        type: "update",
        model: domainModel,
        where: [
          { field: "id", value: row.id },
          { field: "status", value: "active" }
        ],
        update: { primaryOf: orgId }
      }
    ])
  } catch (caught) {
    throw new DomainsError("CONFLICT", "The primary domain just changed. Try again.", { cause: caught })
  }
  const [count, updated] = results as [number, DomainRow | null]
  if (!updated) {
    // The domain was removed or stopped being ready meanwhile, so the batch only cleared the old primary.
    await announce(context, count > 0 ? cleared : [])
    throw new DomainsError("CONFLICT", "That domain just changed. Check its status, then try again.")
  }
  await announce(context, [["domain.primary.changed", { orgId: publicOrg(orgId), domain: summary(updated) }]])
  return toDomain(updated)
}

async function lookup(context: Context, input: { hostname: string }): Promise<HostnameMatch | null> {
  const hostname = normalizeHostname(input.hostname, { allowPort: true })
  if (hostname === null) {
    return null
  }
  const row = await context.db.findOne<DomainRow>({
    model: domainModel,
    where: [{ field: "claimedHostname", value: hostname }]
  })
  if (!row) {
    return null
  }
  return {
    domainId: row.id,
    orgId: publicOrg(row.orgId),
    hostname: row.hostname,
    kind: row.kind,
    status: row.status,
    verified: row.status === "active",
    primary: row.primaryOf !== null
  }
}

async function getPrimary(context: Context, input: { orgId: string | null }): Promise<Domain | null> {
  const row = await context.db.findOne<DomainRow>({
    model: domainModel,
    where: [{ field: "primaryOf", value: input.orgId ?? "" }]
  })
  return row ? toDomain(row) : null
}

/**
 * Subdomains and custom domains for an app's organizations. A custom domain is taken by the organization that proves it
 * owns it with a TXT record, its records are shown and checked, it's checked again on a schedule that backs off while
 * pending and daily once active, and `lookup` says which organization a hostname belongs to.
 */
export function domains<const Options extends Omit<DomainsOptions, "custom"> & { custom: true }>(
  options: Options
): ManagedFeature<DomainsFeature<Omit<Options, "custom"> & Pick<DomainsOptions, "custom">>>
export function domains<const Options extends DomainsOptions>(options: Options): DomainsFeature<Options>
export function domains(
  options: DomainsOptions | (Omit<DomainsOptions, "custom"> & { custom: true })
): BetterAppsFeature | ManagedFeature {
  if (options.custom === true) {
    return {
      definition: {
        id: "domains",
        schema: domainsSchema,
        requires: options.subdomains ? ["hostnames", "subdomains"] : ["hostnames"]
      },
      bind: (provider: DeploymentProvider) =>
        createFeature({
          ...options,
          custom: { provider: provider.binding("hostnames") as NonNullable<DomainsOptions["custom"]>["provider"] },
          dns: options.dns ?? (provider.binding("dns") as DomainsOptions["dns"])
        })
    } satisfies ManagedFeature
  }
  return createFeature(options)
}

function createFeature<const Options extends DomainsOptions>(options: Options) {
  const config = resolve(options)
  return defineFeature({
    id: "domains",
    requires: options.subdomains ? ["subdomains"] : [],
    schema: domainsSchema,
    // Scheduled checks are domains' own events, delivered by later `app.deliverEvents()` runs.
    on: {
      domains: {
        "check.scheduled": ({ data }, context) => scheduledCheck(measured(config, context.measure), context, data)
      } satisfies EventHandlers<DomainsEventData, typeof domainEvents>
    },
    options,
    http: domainsHttp,
    actions: {
      /**
       * Lists the organization's domains in the order they were added, with what it can add.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       */
      list: defineAction({
        input: inputs.list,
        handler: (context): Promise<DomainList> => list(config, context, context.input ?? {})
      }),
      /**
       * Adds a subdomain of the app, or a domain the organization owns.
       *
       * A subdomain works at once. A domain of its own starts as `pending`, and works once its DNS records are found.
       * When the organization has no primary domain, the first one to work becomes that.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't manage the organization's domains.
       * @throws TAKEN Another organization has the subdomain, or this one already added the domain.
       * @throws LIMIT_EXCEEDED The organization has as many domains or subdomains as it can.
       * @throws INVALID_INPUT The app doesn't offer that kind of domain, or the `label` or `hostname` can't be used. The
       * message says why.
       */
      add: defineAction({
        input: inputs.add,
        handler: async (context): Promise<{ domain: Domain }> => ({
          domain: await add(config, context, context.input)
        })
      }),
      /**
       * Reads a domain, with its DNS records and what's wrong with them.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws NOT_FOUND The organization has no such domain.
       */
      get: defineAction({
        input: inputs.domain,
        handler: async (context): Promise<{ domain: Domain }> => ({ domain: await get(context, context.input) })
      }),
      /**
       * Makes a domain the organization's primary one, or stops it from being that.
       *
       * It takes the place of the current one. Links that an organization shares are on its primary domain.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't manage the organization's domains.
       * @throws NOT_FOUND The organization has no such domain.
       * @throws CONFLICT The domain isn't active, or it changed meanwhile. Read it again to see its status.
       */
      setPrimary: defineAction({
        input: inputs.setPrimary,
        handler: async (context): Promise<{ domain: Domain }> => ({
          domain: await setPrimary(config, context, context.input)
        })
      }),
      /**
       * Removes a domain, which stops working for the organization at once.
       *
       * When it was the primary domain, the organization has none until another is made that, or another starts to work.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't manage the organization's domains.
       * @throws NOT_FOUND The organization has no such domain.
       * @throws PROVIDER_ERROR The service that hosts the app's custom domains failed. The domain is still there.
       */
      remove: defineAction({
        input: inputs.domain,
        handler: (context): Promise<void> => remove(measured(config, context.measure), context, context.input)
      }),
      /**
       * Looks up a domain's DNS records now, instead of at its next scheduled check.
       *
       * It answers with what it found. A subdomain has no records to look up, so it stays as it is. A domain that starts
       * to work becomes the organization's primary one when it has none.
       * @throws UNAUTHENTICATED The caller isn't signed in.
       * @throws FORBIDDEN The caller can't manage the organization's domains.
       * @throws NOT_FOUND The organization has no such domain.
       * @throws RATE_LIMITED It was checked less than 10 seconds ago.
       * @throws PROVIDER_ERROR The service that hosts the app's custom domains failed.
       * @throws INVALID_INPUT The app doesn't offer custom domains anymore.
       */
      check: defineAction({
        input: inputs.domain,
        handler: async (context): Promise<{ domain: Domain }> => ({
          domain: await check(measured(config, context.measure), context, context.input)
        })
      }),
      lookup: defineAction({
        input: inputs.lookup,
        serverOnly: true,
        handler: (context): Promise<HostnameMatch | null> => lookup(context, context.input)
      }),
      getPrimary: defineAction({
        input: inputs.org,
        serverOnly: true,
        handler: (context): Promise<Domain | null> => getPrimary(context, context.input)
      }),
      removeAll: defineAction({
        input: inputs.org,
        serverOnly: true,
        handler: (context): Promise<{ removed: number }> =>
          removeAll(measured(config, context.measure), context, context.input)
      })
    }
  })
}

/** The domains feature as `domains()` returns it. */
export type DomainsFeature<Options extends DomainsOptions = DomainsOptions> = ReturnType<typeof createFeature<Options>>
