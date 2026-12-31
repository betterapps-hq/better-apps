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
    runAdapterTests(
      (name, run) => tests.push({ name, run }),
      () => database({ schema })
    )
    for (const { name, run } of tests) {
      sqlite.exec("DELETE FROM reaction; DELETE FROM comment")
      await run()
      process.stdout.write("passed " + name + "\n")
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
