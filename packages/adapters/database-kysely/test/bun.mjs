import { Database } from "bun:sqlite"
import { adapterTestSchema as schema, runAdapterTests } from "@better-apps/adapter-test"
import { generateTables } from "@better-apps/cli"
import { Kysely } from "kysely"
import { kyselyAdapter, nativeSqliteDialect } from "../dist/index.js"

const sqlite = new Database(":memory:")
const client = new Kysely({ dialect: nativeSqliteDialect(sqlite) })
const database = kyselyAdapter(client, { provider: "sqlite" })
try {
  if (process.env.BETTER_APPS_PERF === "1") {
    const { featureSchema } = await import("../../../tooling/adapter-test/test/feature-seeds.ts")
    const { measureFeatures } = await import("../../../tooling/adapter-test/test/feature-performance.ts")
    const generated = await generateTables({ database, tables: featureSchema })
    sqlite.exec("PRAGMA foreign_keys=ON;" + generated.code)
    await measureFeatures(database({ schema: featureSchema }), "kysely-bun")
  } else {
    const { code } = await generateTables({ database, tables: schema })
    sqlite.exec("PRAGMA foreign_keys=ON;" + code)
    const tests = []
    const { outputTransformTests } = await import("../../../tooling/adapter-test/test/output-transforms.ts")
    const register = (name, run) => tests.push({ name, run })
    runAdapterTests(register, () => database({ schema }))
    outputTransformTests(register, (tables) => database({ schema: tables }))
    const failures = []
    for (const { name, run } of tests) {
      sqlite.exec("DELETE FROM reaction; DELETE FROM comment")
      try {
        await run()
        process.stdout.write("passed " + name + "\n")
      } catch (cause) {
        failures.push(new Error(name, { cause }))
        process.stderr.write("failed " + name + "\n")
      }
    }
    if (failures.length) {
      throw new AggregateError(failures, "Bun SQLite adapter regressions")
    }
    if (process.env.BETTER_APPS_BENCH === "1") {
      sqlite.exec("DELETE FROM reaction; DELETE FROM comment")
      const { measureAdapter } = await import("../../../tooling/adapter-test/test/performance.ts")
      await measureAdapter(database({ schema }), "kysely-bun:sqlite")
    }
  }
} finally {
  await client.destroy()
}
