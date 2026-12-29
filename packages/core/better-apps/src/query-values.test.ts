import { inspect } from "node:util"
import { describe, expect, it } from "vite-plus/test"
import { BetterAppsError, hideQueryValues } from "./index.js"

const address = "sam@client.test"

/** What Drizzle throws for a query that failed, with the driver's own error as its cause. */
class QueryError extends Error {
  constructor(
    readonly query: string,
    readonly params: unknown[],
    cause: Error
  ) {
    super(`Failed query: ${query}\nparams: ${params.join(",")}`, { cause })
  }
}

const driverErrors = () => ({
  PostgreSQL: Object.assign(new Error('duplicate key value violates unique constraint "user_email"'), {
    code: "23505",
    severity: "ERROR",
    detail: `Key (email)=(${address}) already exists.`
  }),
  "PostgreSQL, for a value of another type": Object.assign(
    new Error(`invalid input syntax for type uuid: "${address}"`),
    { code: "22P02", severity: "ERROR", where: `unnamed portal parameter $1 = '${address}'` }
  ),
  MySQL: Object.assign(new Error(`Duplicate entry '${address}' for key 'user.email'`), {
    code: "ER_DUP_ENTRY",
    sqlState: "23000",
    sqlMessage: `Duplicate entry '${address}' for key 'user.email'`,
    sql: `insert into user values ('${address}')`
  }),
  PlanetScale: Object.assign(new Error(`desc = Duplicate entry '${address}' for key 'user.email' (errno 1062)`), {
    code: "ALREADY_EXISTS"
  })
})

describe("hideQueryValues", () => {
  it.each(Object.entries(driverErrors()))("leaves what was saved out of an error from %s", (_, cause) => {
    const error = new QueryError(`insert into user (name, email) values ('Sam ''S'' Reyes', ?)`, [address], cause)
    hideQueryValues(error)
    // What a log shows: the messages, stacks and fields of the error and its causes.
    const logged = inspect(error, { depth: 10 })
    expect(logged).not.toContain(address)
    expect(logged).not.toContain("Reyes")
    expect(error).toBeInstanceOf(QueryError)
    expect(error.message).toBe("Failed query: insert into user (name, email) values ('…', ?)")
    expect(error.cause).toMatchObject({ code: cause.code })
    expect(logged).toContain("query-values.test.ts")
  })

  it("says why the database refused it", () => {
    const { PostgreSQL, MySQL } = driverErrors()
    hideQueryValues(PostgreSQL)
    hideQueryValues(MySQL)
    expect(PostgreSQL.message).toBe('duplicate key value violates unique constraint "user_email"')
    expect(MySQL.message).toBe("Duplicate entry … for key 'user.email'")
  })

  it("finds one that another error was thrown for, and leaves every other error as it is", () => {
    const failed = new QueryError("select ?", [address], new Error("The disk is full"))
    const wrapper = new BetterAppsError("CONFLICT", `Try again, ${address}.`, { cause: failed })
    hideQueryValues(wrapper)
    expect(wrapper.message).toBe(`Try again, ${address}.`)
    expect(failed.message).toBe("Failed query: select ?")
    expect(failed.cause).toEqual(new Error("The disk is full"))
    const circular = new Error("Around")
    circular.cause = circular
    for (const other of [circular, "text", null, undefined, Object.freeze(new Error("Frozen"))]) {
      expect(() => hideQueryValues(other)).not.toThrow()
    }
  })
})
