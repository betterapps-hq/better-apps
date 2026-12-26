import type {
  ActionContext,
  Actor,
  BetterAppsEvent,
  DatabaseAdapter,
  EventContext,
  Identity,
  IdentityUser,
  Subjects,
  Where
} from "better-apps"
import type { Config } from "./config.js"
import { notFound, SchedulingError, type Thing } from "./errors.js"
import { pagesOf } from "./pagesOf.js"
import type { ScheduleRow } from "./schema.js"

export type Context = ActionContext<unknown>

/** What working something out or changing it needs, for a call or for an event that's being handled. */
export type Engine = {
  config: Config
  db: DatabaseAdapter
  identity: Identity
  subjects: Subjects
  emit: Context["emit"]
  /** Reports what failed once a change was saved, since the change itself went through. */
  reportError: Context["reportError"]
  now: Date
  /** Who's asking, or `null` for a visitor, the app's server and a timer. */
  actor: Actor | null
  request: Request | null
  /** Whether it's the app's own server code, which skips the rules. */
  trusted: boolean
  /** Whether it handles an event, so that what's due later is sent after the change is saved. */
  isDelivery: boolean
  /** The caller's address, when their provider has checked it. */
  verifiedEmail: () => Promise<string | null>
  /** Who was looked up already, by their id. A call shows everyone the same way throughout. */
  people: Map<string, { user: IdentityUser | undefined; schedule: ScheduleRow | undefined }>
}

/** Runs a lookup when it's first needed, and once. */
export function once<Value>(read: () => Promise<Value>): () => Promise<Value> {
  let found: Promise<Value> | undefined
  return async () => (found ??= read())
}

/** The addresses of some accounts that their provider has checked. Anyone can say they have one that it hasn't. */
export async function readVerifiedEmails(identity: Identity, userIds: readonly string[]): Promise<Map<string, string>> {
  const users = identity.getUsers && userIds.length > 0 ? await identity.getUsers([...userIds]) : []
  return new Map(
    users.flatMap(({ id, email, emailVerified }) =>
      email && emailVerified === true ? [[id, email.toLowerCase()] as const] : []
    )
  )
}

export async function readVerifiedEmail(identity: Identity, actor: Actor | null): Promise<string | null> {
  const emails = await readVerifiedEmails(identity, actor && !actor.anonymous ? [actor.userId] : [])
  return emails.get(actor?.userId ?? "") ?? null
}

export function engineOf(config: Config, context: Context): Engine {
  const { db, identity, subjects, emit, reportError, now, actor, request, trusted } = context
  return {
    config,
    db,
    identity,
    subjects,
    emit,
    reportError,
    now,
    actor,
    request,
    trusted,
    isDelivery: false,
    verifiedEmail: once(async () => readVerifiedEmail(identity, actor)),
    people: new Map()
  }
}

/** The engine for one of scheduling's own events, such as a timer. */
export function engineFor(config: Config, _event: BetterAppsEvent, context: EventContext): Engine {
  const { db, identity, subjects, emit } = context
  return {
    config,
    db,
    identity,
    subjects,
    emit,
    // Core reports what a subscriber throws and gives it the event again, which then finds nothing left to change.
    reportError: (error) => {
      throw error
    },
    now: new Date(),
    actor: null,
    request: null,
    trusted: true,
    isDelivery: true,
    verifiedEmail: async () => null,
    people: new Map()
  }
}

/** The signed-in caller, or a refusal. */
export function requireActor({ actor }: Pick<Engine, "actor">): Actor {
  if (!actor) {
    throw new SchedulingError("UNAUTHENTICATED", "Sign in to do this.")
  }
  return actor
}

/**
 * Refuses what the caller can't see, or that isn't there: neither says which it is. With nobody signed in it's
 * `UNAUTHENTICATED`, since signing in could help, and else `NOT_FOUND`.
 */
export function refuseHidden({ actor, trusted }: Pick<Engine, "actor" | "trusted">, what: Thing): never {
  if (!actor && !trusted) {
    throw new SchedulingError("UNAUTHENTICATED", `That ${what} doesn't exist, or you need to sign in to see it.`)
  }
  return notFound(what)
}

/** The organization someone is acting in, as rows keep it: `""` for none. */
export const orgOf = (actor: Actor | null): string => actor?.orgId ?? ""

export const isPresent = <Value>(value: Value | null | undefined): value is Value =>
  value !== null && value !== undefined

export const unique = <Value>(values: Iterable<Value>): Value[] => [...new Set(values)]

/** Items by what they have in common, in the order they came. */
export function groupsOf<Key, Item>(items: readonly Item[], keyOf: (item: Item) => Key): Map<Key, Item[]> {
  const groups = new Map<Key, Item[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) {
      group.push(item)
    } else {
      groups.set(key, [item])
    }
  }
  return groups
}

/** The values in one list. Where a statement takes few values, as on D1, the adapter sends a list as one. */
export const listSize = 1000

/** The rows whose field has any of these values, however many there are. */
export async function findIn<Row extends Record<string, unknown>>(
  db: DatabaseAdapter,
  model: string,
  field: string,
  values: Iterable<string>,
  where: readonly Where[] = [],
  /** Only these fields, where there are many rows. */
  select?: readonly (keyof Row & string)[]
): Promise<Row[]> {
  const pages = await Promise.all(
    pagesOf(unique(values), listSize).map(async (value) =>
      db.findMany<Row>({
        model,
        where: [{ field, operator: "in", value }, ...where],
        ...(select ? { select: [...select] } : {})
      })
    )
  )
  return pages.flat()
}

export async function findById<Row extends Record<string, unknown>>(
  db: DatabaseAdapter,
  model: string,
  id: string
): Promise<Row | null> {
  return db.findOne<Row>({ model, where: [{ field: "id", value: id }] })
}

/** Which of these people belong to an organization. Without one, there are no members to check, so they all count. */
export async function membersAmong(
  { identity, actor }: Pick<Engine, "identity" | "actor">,
  userIds: Iterable<string>,
  orgId: string
): Promise<Set<string>> {
  const ids = unique(userIds)
  const known = ids.filter((id) => orgId === "" || (actor?.userId === id && orgOf(actor) === orgId))
  const others = ids.filter((id) => !known.includes(id))
  const actors = others.length > 0 ? await identity.getActorsFor(others, orgId) : []
  return new Set([...known, ...actors.map(({ userId }) => userId).filter((id) => others.includes(id))])
}
