import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { adapterTestSchema as schema, runAdapterTests } from "@better-apps/adapter-test"
import { generateTables } from "@better-apps/cli"
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3"
import { PrismaMariaDb } from "@prisma/adapter-mariadb"
import { PrismaMssql } from "@prisma/adapter-mssql"
import { PrismaPg } from "@prisma/adapter-pg"
import { it, describe, expect, beforeAll, beforeEach, afterAll } from "vite-plus/test"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { providers, enabled, sqlFixture, sqlTests } from "../../../tooling/adapter-test/test/sql.js"
import { prismaAdapter, transactionWrite, type PrismaDatabase, type PrismaTransaction } from "./index.js"

function recordingClient(calls: unknown[][]): PrismaDatabase {
  const client: PrismaDatabase = {
    async $executeRawUnsafe() {
      return 0
    },
    async $queryRawUnsafe<T>(sql: string, ...args: unknown[]) {
      calls.push([sql, ...args])
      return [] as T
    },
    async $transaction(run) {
      return run({ ...client })
    }
  }
  return client
}

it("keeps values out of statement text and passes them separately to Prisma", async () => {
  const calls: unknown[][] = []
  const client = recordingClient(calls)
  const db = prismaAdapter(client)({ schema })
  await db.findOne({ model: "comment", where: [{ field: "id", value: "'quoted'" }] })
  expect(calls[0]![0]).not.toContain("quoted")
  expect(calls[0]![1]).toBe("'quoted'")
  expect(
    await db.batchWith({
      operations: [],
      queries: [transactionWrite<PrismaTransaction>(async (tx) => (tx === client ? 0 : 1))]
    })
  ).toBe(true)
  expect(() => db.withTransaction({})).toThrow(/Prisma/)
})
for (const provider of providers) {
  describe.runIf(enabled(provider))(`Prisma on ${provider}`, () => {
    const schemaForRun = fullRun ? featureSchema : schema
    const f = sqlFixture(provider)
    let client: PrismaDatabase & { $disconnect(): Promise<void> }
    beforeAll(async () => {
      const require = createRequire(import.meta.url)
      const bin = join(dirname(require.resolve("prisma/package.json")), "build", "index.js")
      const database = prismaAdapter(recordingClient([]), f.options)
      const { code } = await generateTables({ database, tables: schemaForRun })
      const folder = join(".generated", fullRun ? provider + "-features" : provider, "schema")
      mkdirSync(folder, { recursive: true })
      const name = {
        pg: "postgresql",
        mssql: "sqlserver",
        mysql: "mysql",
        sqlite: "sqlite",
        cockroachdb: "cockroachdb"
      }[provider]
      const config = readFileSync("test/schema.prisma", "utf8")
        .replace("postgresql", name)
        .replace(
          "generator client {",
          provider === "mssql" ? 'generator client {\n  previewFeatures = ["partialIndexes"]' : "generator client {"
        )
        .replace('  schemas = ["adapter_test"]', f.options.schemaName ? `  schemas = ["${f.options.schemaName}"]` : "")
      writeFileSync(join(folder, "schema.prisma"), config)
      writeFileSync(join(folder, "better-apps.prisma"), code!)
      const prisma = (...args: string[]) =>
        execFileSync(process.execPath, [bin, ...args], { encoding: "utf8", stdio: "pipe" })
      prisma("generate", "--schema", folder)
      // The Prisma schema engine requires a datasource even for an offline diff.
      const configPath = join(folder, "..", "prisma.config.ts")
      const url = provider === "sqlite" ? "file:unused.sqlite" : name + "://localhost/unused"
      writeFileSync(configPath, `export default { datasource: { url: "${url}" } }`)
      const ddl = prisma("migrate", "diff", "--config", configPath, "--from-empty", "--to-schema", folder, "--script")
      await f.setup(ddl)
      const adapters = {
        mssql: () => new PrismaMssql(f.sqlServer),
        cockroachdb: () => new PrismaPg({ connectionString: f.connectionString }),
        pg: () => new PrismaPg({ connectionString: f.connectionString }),
        mysql: () =>
          new PrismaMariaDb({
            ...f.mysql,
            timezone: "Z",
            ...(process.env.BETTER_APPS_TEST_PREPARED === "1" ? { prepareCacheLength: 32 } : {})
          }),
        sqlite: () => new PrismaBetterSqlite3({ url: f.file })
      }
      const { PrismaClient } = require(`../.generated/${fullRun ? provider + "-features" : provider}/client`) as {
        PrismaClient: new (options: {
          adapter: PrismaPg | PrismaMssql | PrismaMariaDb | PrismaBetterSqlite3
          transactionOptions?: { timeout: number }
        }) => typeof client
      }
      client = new PrismaClient({
        adapter: adapters[provider](),
        ...(fullRun ? { transactionOptions: { timeout: 120000 } } : {})
      })
    }, 90000)
    if (!fullRun) {
      beforeEach(f.clear)
    }
    afterAll(
      async () => {
        try {
          await client?.$disconnect()
        } finally {
          await f.drop()
        }
      },
      fullRun ? 120000 : undefined
    )
    const open = () => prismaAdapter(client, f.options)({ schema: schemaForRun })
    if (fullRun) {
      return featureCase("prisma-" + provider, open)
    }
    runAdapterTests(it, open)
    it.runIf(provider === "sqlite" || provider === "mysql")(
      "preserves JSON strings on both sides of a native join",
      async () => {
        const db = open()
        for (const [i, metadata] of ["123", "true", "null", '"quoted"', "🐦 東京"].entries()) {
          const commentId = String(i)
          expect(
            await db.create({ model: "comment", data: { id: commentId, subjectId: "s", body: "text", metadata } })
          ).toMatchObject({ metadata })
          await db.create({ model: "reaction", data: { id: commentId, commentId, emoji: "x" } })
          const where = [{ field: "id", value: commentId }]
          expect(await db.findOne({ model: "comment", where })).toMatchObject({ metadata })
          expect(await db.findOne({ model: "comment", where, join: { reaction: true } })).toMatchObject({ metadata })
          expect(await db.findOne({ model: "reaction", where, join: { comment: true } })).toMatchObject({
            comment: { metadata }
          })
        }
      }
    )
    sqlTests("prisma-" + provider, open, (run) => client.$transaction(run))
  })
}
