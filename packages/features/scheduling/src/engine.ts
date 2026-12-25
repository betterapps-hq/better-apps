import type {
  ActionContext,
  Actor,
  BetterAppsEvent,
  DatabaseAdapter,
  EventContext,
  Identity,
  Subjects,
  Where
} from "better-apps"
import type { Config } from "./config.js"
import { SchedulingError } from "./errors.js"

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
}

/** Runs a lookup when it's first needed, and once. */
function once<Value>(read: () => Promise<Value>): () => Promise<Value> {
  let found: Promise<Value> | undefined
  return async () => (found ??= read())
}

export async function readVerifiedEmail(identity: Identity, actor: Actor | null): Promise<string | null> {
  if (!actor || actor.anonymous || !identity.getUsers) {
    return null
  }
  const [user] = await identity.getUsers([actor.userId])
  return user?.id === actor.userId && user.emailVerified === true ? (user.email?.toLowerCase() ?? null) : null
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
    verifiedEmail: once(async () => readVerifiedEmail(identity, actor))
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
    verifiedEmail: async () => null
  }
}

/** The signed-in caller, or a refusal. */
export function requireActor({ actor }: Pick<Engine, "actor">): Actor {
  if (!actor) {
    throw new SchedulingError("UNAUTHENTICATED", "Sign in to do this.")
  }
  return actor
}

/** The organization someone is acting in, as rows keep it: `""` for none. */
export const orgOf = (actor: Actor | null): string => actor?.orgId ?? ""

export const isPresent = <Value>(value: Value | null | undefined): value is Value =>
  value !== null && value !== undefined

export const unique = <Value>(values: Iterable<Value>): Value[] => [...new Set(values)]

// D1 takes 100 values in a statement, and a query has a few besides the list.
const listSize = 90

/** The ids in a query for which of them someone can see. Each way to see something repeats them, and so do its values. */
export const seenAtOnce = 15

/** A list in parts of some size, the last of which can be shorter. */
export function pagesOf<Value>(values: readonly Value[], size: number): Value[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, index) =>
    values.slice(index * size, (index + 1) * size)
  )
}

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
