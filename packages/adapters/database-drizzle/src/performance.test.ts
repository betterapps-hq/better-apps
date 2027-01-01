import { drizzle as d1 } from "drizzle-orm/d1"
import { drizzle as durable } from "drizzle-orm/durable-sqlite"
import { drizzle as proxy } from "drizzle-orm/sqlite-proxy"
import { it, describe, expect } from "vite-plus/test"
import { fullRun, measureFeatures } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema as schema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { makeTables } from "../../../tooling/testing/src/tables.js"
import { open, openD1, closeD1 } from "../test/databases.js"
import { generatedServer } from "../test/generated.js"
import { drizzleAdapter } from "./index.js"

const expected = { models: 36, rows: 255048 }

describe.runIf(fullRun)("full feature workload", () => {
  it("drizzle-d1", async () => {
    const { tables, statements } = await makeTables(schema, "sqlite")
    try {
      const db = d1(await openD1(statements))
      const adapter = drizzleAdapter(db, { provider: "sqlite", schema: tables })({ schema })
      expect(await measureFeatures(adapter, "drizzle-d1")).toMatchObject(expected)
    } finally {
      await closeD1()
    }
  }, 600000)
  for (const kind of ["sqlite", "transaction", "sync"] as const) {
    it(
      "drizzle-" + kind,
      async () => {
        const { tables, statements } = await makeTables(schema, "sqlite")
        const options = { provider: "sqlite", schema: tables } as const
        const { sqlite, storage, query, atomic } = open(undefined, statements)
        try {
          const db =
            kind === "sync"
              ? durable(storage)
              : proxy(
                  async (sql, params, method) => query(sql, params, method),
                  (queries) => atomic(() => queries.map(({ sql, params, method }) => query(sql, params, method)))
                )
          expect(
            await measureFeatures(
              drizzleAdapter(db, { ...options, batch: kind !== "transaction" })({ schema }),
              "drizzle-" + kind
            )
          ).toMatchObject(expected)
        } finally {
          sqlite.close()
        }
      },
      600000
    )
  }
  for (const kind of ["pg", "http", "ws", "mysql"] as const) {
    it(
      "drizzle-" + kind,
      async () => {
        const fixture = await generatedServer(kind)(schema)
        try {
          expect(await measureFeatures(fixture.open(), "drizzle-" + kind)).toMatchObject(expected)
        } finally {
          await fixture.close()
        }
      },
      600000
    )
  }
})
