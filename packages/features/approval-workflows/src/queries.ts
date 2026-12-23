import type { WriteOperation } from "better-apps"
import type { Engine } from "./loadRun.js"

/**
 * The most queries a call or a delivery makes, so a request stays within the 50 that Cloudflare D1 allows on its free
 * plan, which counts every statement of a batch. The outbox takes the other four: it finds, claims and removes an event,
 * and writes what was left for later.
 */
const mostQueries = 46

/** D1 binds at most 100 values a query, so an insert of many rows is split by how many columns they have. */
const boundValues = 100
const eventColumns = 11

/** What changing one run takes, such as a step that ends and the next one opening. One that asks many people takes more. */
export const runQueries = 20

/** A call's or a delivery's share of queries. */
export type Share = {
  /** The engine to work with, which counts what's asked of the database, the identity provider and the app's records. */
  engine: Engine
  /** Whether that many more fit. */
  hasRoomFor: (queries: number) => boolean
}

function insertsFor(rows: number, columns: number): number {
  return Math.ceil(rows / Math.floor(boundValues / columns))
}

function statementsOf(operation: WriteOperation): number {
  return operation.type === "createMany"
    ? insertsFor(operation.data.length, Object.keys(operation.data[0] ?? {}).length)
    : 1
}

/** Counts the queries some work makes, so it can stop in time and leave the rest for the next call or delivery. */
export function shareOf(engine: Engine): Share {
  let made = 0
  let events = 0
  const eventInserts = () => insertsFor(events, eventColumns)
  const counted = <Target extends object>(target: Target): Target =>
    new Proxy(target, {
      get: (found, key) => {
        const value: unknown = Reflect.get(found, key)
        if (typeof value !== "function") {
          return value
        }
        return (...input: unknown[]): unknown => {
          if (key === "batch") {
            // Core writes the events emitted so far with it.
            made += (input[0] as WriteOperation[]).reduce((sum, one) => sum + statementsOf(one), eventInserts())
            events = 0
          } else {
            made += 1
          }
          return Reflect.apply(value, found, input)
        }
      }
    })
  return {
    engine: {
      ...engine,
      db: counted(engine.db),
      identity: counted(engine.identity),
      subjects: counted(engine.subjects),
      emit: (...event) => {
        events += 1
        engine.emit(...event)
      }
    },
    hasRoomFor: (queries) => made + eventInserts() + queries <= mostQueries
  }
}
