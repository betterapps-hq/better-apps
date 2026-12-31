import type { DatabaseAdapter } from "@better-apps/core"
import type { Identity } from "./identity.js"
import type { Subjects } from "./subjects.js"
import type { WaitUntil } from "./wait-until.js"

/** How long work goes on starting new things, so runs of a job that comes every minute don't pile up. */
const longestWorkMs = 30_000

/**
 * The part of the queries a database allows after which nothing new starts. The rest is for finishing what did, and for
 * queries that core can't count, such as those that the app's own handlers and rules make.
 */
const startingShare = 0.5

/** One request or one `app.deliverEvents()`: what its work goes through, and how much it can still ask for. */
export interface Run {
  db: DatabaseAdapter
  identity: Identity
  subjects: Subjects
  waitUntil: WaitUntil | undefined
  /**
   * Starts the time that some work has, and returns whether it can start something new: there's time left, and the run
   * hasn't made too many of the queries that its database allows.
   */
  startWork(): () => boolean
}

/** Returns an object whose calls are counted with `count`. */
function counted<Target extends object>(target: Target, count: () => void): Target {
  return new Proxy(target, {
    get: (found, key) => {
      const value: unknown = Reflect.get(found, key)
      if (typeof value !== "function") {
        return value
      }
      return (...input: unknown[]): unknown => {
        count()
        return Reflect.apply(value, found, input)
      }
    }
  })
}

/**
 * Starts a run. Where the database limits the queries of a request, it counts them, and with them what's asked of the
 * sign-in provider and of the app's records, since those are often kept in the same database.
 */
export function startRun(
  { db, identity, subjects }: Pick<Run, "db" | "identity" | "subjects">,
  waitUntil: WaitUntil | undefined
): Run {
  const most = db.limits?.queriesPerRequest ?? Infinity
  let made = 0
  const count = () => {
    made += 1
  }
  const through = <Target extends object>(target: Target) => (most === Infinity ? target : counted(target, count))
  return {
    db: through(db),
    identity: through(identity),
    subjects: through(subjects),
    waitUntil,
    startWork: () => {
      const until = Date.now() + longestWorkMs
      return () => Date.now() < until && made < most * startingShare
    }
  }
}
