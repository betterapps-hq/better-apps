// Stands in for Neon's proxy, which runs what Neon's driver sends it over HTTP on a PostgreSQL. The real one, as Neon
// gives it out for local use, looks the password up again for every query, so tests would take ten times as long. The
// tests of the Drizzle adapter do go through it.
import type { Pool, PoolClient } from "pg"

type Sent = { query: string; params: unknown[] }

/** Runs a query, with every value as the text that PostgreSQL sends, since Neon's driver reads that itself. */
async function run(database: Pool | PoolClient, { query, params }: Sent) {
  const { command, rowCount, fields, rows } = await database.query({
    text: query,
    values: params,
    rowMode: "array",
    types: { getTypeParser: () => (value: unknown) => value }
  })
  return { command, rowCount, fields, rows, rowAsArray: true }
}

/** Runs queries in one transaction. */
async function runAll(pool: Pool, queries: readonly Sent[]) {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const results = []
    for (const query of queries) {
      results.push(await run(client, query))
    }
    await client.query("COMMIT")
    return { results }
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
  }
}

/** Returns the `fetch` for Neon's driver, with the databases it reaches by their names. */
export const createNeonFetch =
  (pools: ReadonlyMap<string, Pool>) =>
  async (_url: string, request: { body: string; headers: Record<string, string> }): Promise<Response> => {
    const name = new URL(request.headers["Neon-Connection-String"] ?? "").pathname.slice(1)
    const pool = pools.get(name)
    if (!pool) {
      throw new Error(`There's no "${name}" database.`)
    }
    const sent = JSON.parse(request.body) as Sent | { queries: Sent[] }
    try {
      return Response.json(await ("queries" in sent ? runAll(pool, sent.queries) : run(pool, sent)))
    } catch (error) {
      // Neon sends what PostgreSQL said of the error, and the driver throws it again.
      return Response.json({ ...(error as Error), message: (error as Error).message }, { status: 400 })
    }
  }
