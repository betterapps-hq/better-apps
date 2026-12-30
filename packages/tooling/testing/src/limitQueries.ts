import { mostD1Queries, type TestDatabase } from "./database.js"
import { databaseKind } from "./kinds.js"

/** For tests of how many queries something takes. D1 has a limit for each request. */
export const countsQueries = databaseKind === "sqlite" || databaseKind === "d1"

/** The values that Cloudflare D1 takes in one statement, and how long its text can be. */
const mostValues = 100
const mostText = 100_000

/** The queries of one request, until its answer is there and after that. */
type Counted = { queries: number; most: number; atLastLap: number }

/**
 * Refuses the queries a request makes past the 1,000 that Cloudflare D1 allows on its free plan, or past `most`, and one
 * with more values than D1 takes. A batch counts as one, as it does there. Only what runs through the function it
 * returns is limited, each time as a request of its own, also when several of them run at once. What a request leaves
 * running after its answer isn't limited, and `lap` says how many queries the request that it's called in has made
 * since the last time. On Postgres and MySQL nothing is counted.
 */
export function limitQueries(database: TestDatabase, most = mostD1Queries) {
  // Not imported, since a browser that runs stories has no such module.
  const { AsyncLocalStorage } = process.getBuiltinModule("node:async_hooks")
  const requests = new AsyncLocalStorage<Counted>()
  database.onStatement((sql, place) => {
    const own = countsQueries ? requests.getStore() : undefined
    if (own && place === 0) {
      own.queries += 1
    }
    if (own && own.most < Infinity) {
      const values = sql.split("?").length - 1
      if (own.queries > own.most) {
        throw new Error("Too many queries for one request.")
      }
      if (values > mostValues) {
        throw new Error(`${values} values in one statement: ${sql.slice(0, 200)}`)
      }
      if (sql.length > mostText) {
        throw new Error(`${sql.length} characters in one statement: ${sql.slice(0, 200)}`)
      }
    }
  })
  const count = async <Result>(
    request: () => Promise<Result>,
    limit = most
  ): Promise<{ result: Result; queries: number }> => {
    const own: Counted = { queries: 0, most: limit, atLastLap: 0 }
    return requests.run(own, async () => {
      try {
        const result = await request()
        return { result, queries: own.queries }
      } finally {
        own.most = Infinity
      }
    })
  }
  const lap = (): number => {
    const own = requests.getStore()
    if (!own) {
      return 0
    }
    const queries = own.queries - own.atLastLap
    own.atLastLap = own.queries
    return queries
  }
  return Object.assign(count, { lap })
}
