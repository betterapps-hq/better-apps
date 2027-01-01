import { adapterTestSchema as schema, runAdapterTests } from "@better-apps/adapter-test"
import { DummyDriver, Kysely, PostgresDialect, type Transaction } from "kysely"
import pg from "pg"
import { it, describe, expect, beforeAll, beforeEach, afterAll } from "vite-plus/test"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { guardedWriteTests } from "../../../tooling/adapter-test/test/guarded-writes.js"
import { jsonMembershipTests, jsonStringFilterTests } from "../../../tooling/adapter-test/test/json-membership.js"
import { outputTransformTests } from "../../../tooling/adapter-test/test/output-transforms.js"
import { relationSchema, relationTests } from "../../../tooling/adapter-test/test/relations.js"
import { providers, enabled, sqlSchemaTests, sqlFixture, sqlTests } from "../../../tooling/adapter-test/test/sql.js"
import { generatedKysely } from "../test/generated.js"
import { kyselyAdapter, transactionWrite } from "./index.js"

it("keeps parameters separate through Kysely and binds callbacks to its transaction", async () => {
  const queries: string[] = []
  const dialect = new PostgresDialect({ pool: new pg.Pool() })
  const database = new Kysely({
    dialect: {
      createDriver: () => new DummyDriver(),
      createAdapter: () => dialect.createAdapter(),
      createIntrospector: (db) => dialect.createIntrospector(db),
      createQueryCompiler: () => dialect.createQueryCompiler()
    },
    log: (event) => {
      queries.push(event.query.sql)
    }
  })
  try {
    const db = kyselyAdapter(database)({ schema })
    expect(await db.findOne({ model: "comment", where: [{ field: "id", value: "keep-private" }] })).toBeNull()
    expect(queries[0]).toContain("$1")
    expect(queries[0]).not.toContain("keep-private")
    await db.findOne({ model: "reaction", where: [{ field: "id", value: "private-id" }], join: { comment: true } })
    expect(queries).toHaveLength(2)
    expect(queries[1]).toMatch(/left join/i)
    expect(queries[1]).not.toContain("private-id")
    expect(
      await db.batchWith({
        queries: [transactionWrite<Transaction<unknown>>(async (tx) => (tx.isTransaction ? 1 : 0))],
        operations: []
      })
    ).toBe(true)
    expect(() => kyselyAdapter(database)({ schema }).withTransaction({})).toThrow(/Kysely/)
  } finally {
    await database.destroy()
  }
})
for (const name of [...providers, "node:sqlite"] as const) {
  const provider = name === "node:sqlite" ? "sqlite" : name
  if (!enabled(provider)) {
    continue
  }
  describe(`Kysely on ${name}`, () => {
    const schemaForRun = fullRun ? featureSchema : relationSchema
    const f = sqlFixture(provider)
    let fixture: Awaited<ReturnType<typeof generatedKysely>>
    beforeAll(
      async () => {
        fixture = await generatedKysely(name, schemaForRun, f)
      },
      fullRun ? 120000 : undefined
    )
    if (!fullRun) {
      beforeEach(f.clear)
    }
    afterAll(() => fixture?.close(), fullRun ? 120000 : undefined)
    const open = () => fixture.open()
    if (fullRun) {
      return featureCase("kysely-" + name, open)
    }
    runAdapterTests(it, open)
    outputTransformTests(it, (tables) => fixture.database({ schema: tables }))
    relationTests(open)
    sqlSchemaTests(() => fixture.database)
    jsonStringFilterTests(open, f.options.schemaName)
    if (provider === "pg" || provider === "cockroachdb" || provider === "mysql") {
      jsonMembershipTests(open, f.options.schemaName)
    }
    if (f.options.schemaName) {
      guardedWriteTests(open, f.options.schemaName)
    }
    sqlTests("kysely-" + name, open, (run) => fixture.client.transaction().execute(run))
  })
}
