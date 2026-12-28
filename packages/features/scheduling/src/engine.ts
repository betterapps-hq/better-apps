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
import type { SentEvents } from "./events.js"
import { pagesOf } from "./pagesOf.js"
import { scheduleModel, type ScheduleRow } from "./schema.js"

export type Context = ActionContext<unknown, SentEvents>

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
  /** What was looked up already. */
  known: Known
}

/** What was looked up of some things, by their ids. Each is looked up once, also when several ask at the same time. */
type Lookup<Value> = Map<string, Promise<Value | undefined>>

/** What a call looked up already of the people in it. So each part of it can ask for what it needs. */
export type Known = {
  users: Lookup<IdentityUser>
  schedules: Lookup<ScheduleRow[]>
  /** Who belongs to an organization, by its id. */
  members: Map<string, Lookup<true>>
}

export const nothingKnown = (): Known => ({ users: new Map(), schedules: new Map(), members: new Map() })

/** Forgets what decides a change, for when it's worked out again. Everyone's name can stay as it was. */
export function lookAgain({ known }: Pick<Engine, "known">): void {
  known.schedules.clear()
  known.members.clear()
}

/** Looks some things up by their ids, besides the ones that are known already. */
async function lookUp<Value>(
  known: Lookup<Value>,
  ids: Iterable<string>,
  read: (missing: string[]) => Promise<ReadonlyMap<string, Value>>
): Promise<Map<string, Value>> {
  const all = unique(ids)
  const missing = all.filter((id) => !known.has(id))
  if (missing.length > 0) {
    const reading = read(missing)
    missing.forEach((id) =>
      known.set(
        id,
        reading.then((found) => found.get(id))
      )
    )
  }
  const found = await Promise.all(all.map(async (id) => [id, await known.get(id)] as const))
  return new Map(found.flatMap(([id, value]) => (value === undefined ? [] : [[id, value]])))
}

/** Looks up what an app's identity provider says of some people. */
export async function readUsers(
  { identity, known }: Pick<Engine, "identity" | "known">,
  userIds: Iterable<string>
): Promise<Map<string, IdentityUser>> {
  return lookUp(known.users, userIds, async (missing) => {
    const users = identity.getUsers ? await identity.getUsers(missing) : []
    return new Map(users.map((user) => [user.id, user]))
  })
}

/** Reads all the schedules of some people. */
export async function readSchedulesOf(
  { db, known }: Pick<Engine, "db" | "known">,
  userIds: Iterable<string>
): Promise<Map<string, ScheduleRow[]>> {
  return lookUp(known.schedules, userIds, async (missing) =>
    groupsOf(await findIn<ScheduleRow>(db, scheduleModel, "userId", missing), ({ userId }) => userId ?? "")
  )
}

/** Runs a lookup when it's first needed, and once. */
export function once<Value>(read: () => Promise<Value>): () => Promise<Value> {
  let found: Promise<Value> | undefined
  return async () => (found ??= read())
}

/** The addresses of some accounts that their provider has checked. Anyone can say they have one that it hasn't. */
export async function readVerifiedEmails(
  engine: Pick<Engine, "identity" | "known">,
  userIds: Iterable<string>
): Promise<Map<string, string>> {
  const users = await readUsers(engine, userIds)
  return new Map(
    [...users].flatMap(([id, { email, emailVerified }]) =>
      email && emailVerified === true ? [[id, email.toLowerCase()] as const] : []
    )
  )
}

/** The caller's address, when their provider has checked it. */
export async function readOwnEmail(engine: Pick<Engine, "identity" | "known" | "actor">): Promise<string | null> {
  const { actor } = engine
  const emails = await readVerifiedEmails(engine, actor && !actor.anonymous ? [actor.userId] : [])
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
    known: nothingKnown()
  }
}

/** The engine for one of scheduling's own events, such as a timer. */
export function engineFor(config: Config, _event: BetterAppsEvent, context: EventContext<SentEvents>): Engine {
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
    known: nothingKnown()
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
  { identity, actor, known }: Pick<Engine, "identity" | "actor" | "known">,
  userIds: Iterable<string>,
  orgId: string
): Promise<Set<string>> {
  const ids = unique(userIds)
  const sure = ids.filter((id) => orgId === "" || (actor?.userId === id && orgOf(actor) === orgId))
  const others = ids.filter((id) => !sure.includes(id))
  const inOrg: Lookup<true> = known.members.get(orgId) ?? new Map()
  known.members.set(orgId, inOrg)
  const found = await lookUp(inOrg, others, async (missing) => {
    const actors = await identity.getActorsFor(missing, orgId)
    return new Map(actors.map(({ userId }) => [userId, true]))
  })
  return new Set([...sure, ...found.keys()])
}
