import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { generateTables } from "@better-apps/cli"
import type { DatabaseSchema } from "@better-apps/core"
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3"
import { PrismaMariaDb } from "@prisma/adapter-mariadb"
import { PrismaMssql } from "@prisma/adapter-mssql"
import { PrismaPg } from "@prisma/adapter-pg"
import { sqlFixture, type providers } from "../../../tooling/adapter-test/test/sql.js"
import { prismaAdapter, type PrismaDatabase } from "../src/index.js"

type Client = PrismaDatabase & { $disconnect(): Promise<void> }
export function recordingClient(calls: unknown[][]): PrismaDatabase {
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

// Better Auth revisits schemas. Generate a matching client and migration once per distinct model file in this suite.
export function prismaFixture(provider: (typeof providers)[number], folderName: string, fullRun = false) {
  const f = sqlFixture(provider)
  const clients = new Map<string, { ddl: string; folder: string }>()
  async function setup(schemaForRun: DatabaseSchema) {
    let client: Client | undefined
    async function close() {
      try {
        await client?.$disconnect()
      } finally {
        await f.drop()
      }
    }
    try {
      const require = createRequire(import.meta.url)
      const bin = join(dirname(require.resolve("prisma/package.json")), "build", "index.js")
      const { code } = await generateTables({
        database: prismaAdapter(recordingClient([]), f.options),
        tables: schemaForRun
      })
      let generated = clients.get(code!)
      if (!generated) {
        const folder = join(".generated", folderName, String(clients.size), "schema")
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
          .replace(
            '  schemas = ["adapter_test"]',
            f.options.schemaName ? `  schemas = ["${f.options.schemaName}"]` : ""
          )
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
        generated = { ddl, folder }
        clients.set(code!, generated)
      }
      await f.setup(generated.ddl)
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
      const { PrismaClient } = require(resolve(generated.folder, "..", "client")) as {
        PrismaClient: new (options: {
          adapter: PrismaPg | PrismaMssql | PrismaMariaDb | PrismaBetterSqlite3
          transactionOptions?: { timeout: number }
        }) => Client
      }
      client = new PrismaClient({
        adapter: adapters[provider](),
        ...(fullRun ? { transactionOptions: { timeout: 120000 } } : {})
      })
      if (provider === "pg" || provider === "cockroachdb") {
        // CockroachDB needs the CREATE committed before SET NOT NULL changes the column metadata.
        const { requiredListMigrations } = await import("../../../tooling/cli/src/prisma.js")
        const { sqlTables } = await import("../../../tooling/cli/src/sql-schema.js")
        for (const { sql } of requiredListMigrations(sqlTables(schemaForRun, provider), f.options.schemaName)) {
          await client.$executeRawUnsafe(sql)
        }
      }

      const databaseClient = client
      const database = prismaAdapter(databaseClient, f.options)
      return {
        client,
        database,
        open: (generateId?: (table: string) => string) =>
          prismaAdapter(databaseClient, { ...f.options, generateId })({ schema: schemaForRun }),
        close
      }
    } catch (error) {
      await close()
      throw error
    }
  }
  return { setup, clear: f.clear, schemaName: f.options.schemaName }
}
