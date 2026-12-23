// What the links a browser opened give it: which of them still count, and for whom.
import type { Actor, GrantArgs, GrantCheck, Share, SubjectContext, SubjectGrants, SubjectRef, Where } from "better-apps"
import { chunks } from "./chunks.js"
import { rulesFor, type Config } from "./config.js"
import { grantEntries, grantKey, type GrantEntry } from "./cookie.js"
import { isOpen, ownerKey, personOf, serverMade, sharedLink } from "./link.js"
import type { LinkRules } from "./options.js"
import { linkModel, type LinkRow } from "./schema.js"

const refOf = (row: LinkRow): SubjectRef => ({ subjectType: row.subjectType ?? "", subjectId: row.subjectId ?? "" })

const recordKey = ({ subjectType, subjectId }: SubjectRef) => JSON.stringify([subjectType, subjectId])

/**
 * What's shared through the links in each request's cookie, one share per link, the one opened last at the end. A link
 * that waits for sign-in shares nothing until the right person signs in. Nothing is kept between checks, so turning a
 * link off or changing its metadata counts at once, even for a live connection that reuses its request.
 */
export function grantsFor(config: Config): SubjectGrants {
  return {
    async getShares(checks: readonly GrantCheck[], { reportError }: GrantArgs, context: SubjectContext) {
      const opened = await openedLinks(config, checks, reportError, context)
      const visits = checks.map(({ actor }, index) => ({ actor, links: opened[index] ?? [] }))
      const letsIn = await signInCheck(visits, reportError, context)
      return visits.map(({ actor, links }) => links.filter((row) => letsIn(actor, row)).map(toShare))
    }
  }
}

/** What a link shares: the app's data on it, and the person it's for, whose address is their id. */
function toShare(row: LinkRow): Share {
  const person = personOf(row)
  return { metadata: row.metadata, person: person && { id: person.email, name: person.name, email: person.email } }
}

/**
 * Whether a link the request's browser opened is waiting for sign-in: it counts on the record, and would let its
 * visitor in if they signed in as the right person.
 */
export async function awaitsSignIn(config: Config, check: GrantCheck, context: SubjectContext): Promise<boolean> {
  // A lookup that fails has no honest answer here, so it fails the call.
  const fail = (error: unknown): never => {
    throw error
  }
  const [links = []] = await openedLinks(config, [check], fail, context)
  const letsIn = await signInCheck([{ actor: check.actor, links }], fail, context)
  return links.some((row) => !letsIn(check.actor, row))
}

/**
 * Tells whether a link lets someone in. One that waits for sign-in takes a user, though not an anonymous one, and when
 * it's for a person, one whose address is that person's and checked by their provider. Users are looked up once, and
 * only for links that name someone. When the lookup fails, those links let nobody in, and others still count.
 */
async function signInCheck(
  visits: readonly { actor: Actor | null; links: readonly LinkRow[] }[],
  reportError: GrantArgs["reportError"],
  context: SubjectContext
): Promise<(actor: Actor | null, row: LinkRow) => boolean> {
  const isSignedIn = (actor: Actor | null): actor is Actor => actor !== null && actor.anonymous !== true
  const asked = visits.flatMap(({ actor, links }) =>
    isSignedIn(actor) && links.some((row) => row.signIn && row.forEmail !== null) ? [actor.userId] : []
  )
  const emailOf = new Map<string, string>()
  if (asked.length > 0) {
    try {
      for (const user of (await context.identity.getUsers?.([...new Set(asked)])) ?? []) {
        if (user.email && user.emailVerified === true) {
          emailOf.set(user.id, user.email.trim().toLowerCase())
        }
      }
    } catch (error) {
      reportError(error)
    }
  }
  return (actor, row) =>
    !row.signIn || (isSignedIn(actor) && (row.forEmail === null || emailOf.get(actor.userId) === row.forEmail))
}

/**
 * The links in each request's cookie that count on the record it asks about, the one opened last at the end, whoever
 * they're for. One query reads every request's links, and a link counts for its own record when it's on, unexpired, and
 * in the record's current organization. Requests without the cookie cost nothing.
 */
async function openedLinks(
  config: Config,
  checks: readonly GrantCheck[],
  reportError: GrantArgs["reportError"],
  context: SubjectContext
): Promise<LinkRow[][]> {
  const none = () => checks.map(() => [])
  const entriesOf = checks.map(({ subjectType, request }) =>
    rulesFor(config, subjectType) ? grantEntries(request, config.cookie.name) : []
  )
  const entries = entriesOf.flat()
  if (entries.length === 0) {
    return none()
  }
  const now = new Date()
  const asking = checks.filter((_, index) => (entriesOf[index] ?? []).length > 0)
  const rows = await readLinks(context, entries, asking)
  // A link counts only for an entry with its code and its scope, so the same code in another scope never matches.
  const byKey = new Map(
    rows.filter((row) => row.grantsView && isOpen(row, now) && mayGrant(config, row)).map((row) => [grantKey(row), row])
  )
  const links = checks.map((check, index) =>
    (entriesOf[index] ?? []).flatMap((entry) => {
      const row = byKey.get(grantKey(entry))
      return row && row.subjectType === check.subjectType && row.subjectId === check.subjectId ? [row] : []
    })
  )
  const found = [...new Set(links.flat())]
  if (found.length === 0) {
    return none()
  }
  // The record's organization must still be the link's, looked up once per record however many links it has.
  const records = new Map(found.map((row) => [recordKey(refOf(row)), refOf(row)]))
  const orgIds = await context.subjects.getOrgIds([...records.values()])
  const orgOf = new Map([...records.keys()].map((key, index) => [key, orgIds[index] ?? ""]))
  const placed = found.filter((row) => orgOf.get(recordKey(refOf(row))) === row.orgId)
  // A person's link outside any organization counts while its maker could still make it. Each maker is checked once,
  // however many requests hold the link.
  const isPersonal = (row: LinkRow) => row.orgId === "" && !serverMade(row)
  const personal = placed.filter(isPersonal)
  const valid = new Set([
    ...placed.filter((row) => !isPersonal(row)),
    ...(personal.length > 0 ? await stillShared(config, context, personal, reportError) : [])
  ])
  return links.map((rowsOf) => rowsOf.filter((row) => valid.has(row)))
}

/**
 * Whether a link may still let people in: its subject type still says who can share, unless the server made the link
 * for itself, and a link to an organization's record is the organization's. So taking `canShare` away ends the access
 * people's links give at once.
 */
function mayGrant(config: Config, row: LinkRow): boolean {
  const rules = rulesFor(config, row.subjectType)
  return (
    rules !== undefined &&
    (serverMade(row) || rules.canShare !== undefined) &&
    (row.orgId === "" || row.owner === ownerKey("org", row.orgId))
  )
}

/**
 * The links a batch of checks may be granted by, in as few queries as it takes: by their codes, 90 to a query, or, when
 * the checks name fewer records than that takes, such as one record shown to many live viewers, by those records. Only
 * links whose code and scope an entry holds come back.
 */
async function readLinks(
  context: SubjectContext,
  entries: readonly GrantEntry[],
  checks: readonly SubjectRef[]
): Promise<LinkRow[]> {
  const wanted = new Set(entries.map(grantKey))
  const records = new Map<string, Set<string>>()
  for (const { subjectType, subjectId } of checks) {
    records.set(subjectType, (records.get(subjectType) ?? new Set()).add(subjectId))
  }
  const byRecord = [...records].flatMap(([subjectType, ids]) =>
    chunks([...ids]).map((list): Where[] => [
      { field: "subjectType", value: subjectType },
      { field: "subjectId", operator: "in", value: list }
    ])
  )
  const byCode = chunks([...new Set(entries.map((entry) => entry.code))]).map((list): Where[] => [
    { field: "code", operator: "in", value: list }
  ])
  const read = await Promise.all(
    (byRecord.length < byCode.length ? byRecord : byCode).map(async (where) =>
      // Only links that grant access, since other scopes may have links with the same codes.
      context.db.findMany<LinkRow>({ model: linkModel, where: [...where, { field: "grantsView", value: true }] })
    )
  )
  return read.flat().filter((row) => wanted.has(grantKey(row)))
}

/**
 * The links outside any organization whose maker could still make them: they can see the record, and `canShare` allows
 * the link. Such a link stands for its maker alone, so it grants nothing once they lose access. An organization's links
 * stand for the organization instead, and outlive the members who made them. When a check fails, such as when the
 * identity service is down, these links grant nothing to any request in the batch being checked, and other links still
 * count.
 */
async function stillShared(
  config: Config,
  context: SubjectContext,
  rows: readonly LinkRow[],
  reportError: GrantArgs["reportError"]
): Promise<LinkRow[]> {
  try {
    return await sharedByMaker(config, context, rows)
  } catch (error) {
    // Reported, so links don't quietly stop granting, such as after an identity key rotation.
    reportError(error)
    return []
  }
}

async function sharedByMaker(config: Config, context: SubjectContext, rows: readonly LinkRow[]): Promise<LinkRow[]> {
  const makers = await context.identity.getActorsFor([...new Set(rows.map((row) => row.createdBy))], null)
  const makerOf = new Map(makers.map((maker) => [maker.userId, maker]))
  const checks = rows.flatMap((row) => {
    const maker = makerOf.get(row.createdBy)
    return maker ? [{ row, maker }] : []
  })
  // Without the request, so the check is the maker's own access, not what the visitor's links grant.
  const viewable = await context.subjects.canViewMany(checks.map(({ row, maker }) => ({ actor: maker, ...refOf(row) })))
  const allowed = await Promise.all(
    checks.map(
      async ({ row, maker }, index) =>
        viewable[index] === true && allowsLink(rulesFor(config, row.subjectType), maker, refOf(row), row)
    )
  )
  return checks.flatMap(({ row }, index) => (allowed[index] ? [row] : []))
}

/**
 * Whether `canShare` lets someone make a link, or keep it, as `row` describes it. Without `canShare`, a link that lets
 * nobody in is open to whoever can see the record, and one that does is open to nobody.
 */
export async function allowsLink(
  rules: LinkRules | undefined,
  actor: Actor,
  ref: SubjectRef,
  row: Parameters<typeof sharedLink>[0]
): Promise<boolean> {
  if (!rules?.canShare) {
    return rules !== undefined && !row.grantsView
  }
  return (await rules.canShare({ actor, ...ref, link: sharedLink(row) })) === true
}
