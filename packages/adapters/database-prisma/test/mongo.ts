import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, dirname } from "node:path"
import { generateTables } from "@better-apps/cli"
import type { DatabaseSchema } from "@better-apps/core"
import { prismaAdapter, type MongoDatabase } from "../src/index.js"
const require = createRequire(import.meta.url)

interface Client extends MongoDatabase {
  $disconnect(): Promise<void>
  $runCommandRaw(command: object): Promise<unknown>
  badge: { deleteMany(): Promise<unknown> }
  note: { deleteMany(): Promise<unknown> }
  comment: { deleteMany(): Promise<unknown> }
  reaction: { deleteMany(): Promise<unknown> }
}

export function mongoSetup(objectId: boolean | readonly string[], prefix: string, fullRun = false) {
  const folders = new Map<string, string>()
  const options = { provider: "mongodb", objectId } as const
  return async (schemaForRun: DatabaseSchema) => {
    const { code } = await generateTables({
      database: prismaAdapter(
        {
          async $transaction() {
            throw new Error("schema only")
          }
        },
        options
      ),
      tables: schemaForRun
    })
    const previous = folders.get(code!)
    const folder = previous ?? ".generated/" + prefix + "/" + folders.size
    mkdirSync(folder, { recursive: true })
    const file = join(folder, "schema.prisma")
    const provider =
      "node " + JSON.stringify(require.resolve("prisma-mongo-client/generator-build").replaceAll("\\", "/"))
    writeFileSync(
      file,
      `generator client {
  provider = ${JSON.stringify(provider)}
  output = "./client"
}
datasource db {
  provider = "mongodb"
  url = env("DATABASE_URL")
}
${code}`
    )
    const bin = join(dirname(require.resolve("prisma-mongo-cli/package.json")), "build", "index.js")
    const url =
      "mongodb://127.0.0.1:27019/adapter_" +
      crypto.randomUUID().replaceAll("-", "") +
      "?directConnection=true&replicaSet=rs0"
    for (const args of [...(previous ? [] : [["generate"]]), ["db", "push", "--skip-generate"]]) {
      execFileSync(process.execPath, [bin, ...args, "--schema", file], {
        env: { ...process.env, DATABASE_URL: url },
        stdio: "pipe"
      })
    }

    const { PrismaClient } = require("../" + folder + "/client") as {
      PrismaClient: new (config: { datasourceUrl: string; transactionOptions?: { timeout: number } }) => Client
    }
    folders.set(code!, folder)
    const db = new PrismaClient({ datasourceUrl: url, ...(fullRun ? { transactionOptions: { timeout: 120000 } } : {}) })
    async function close() {
      try {
        await db.$runCommandRaw({ dropDatabase: 1 })
      } finally {
        await db.$disconnect()
      }
    }
    try {
      const { mongoUniqueIndexes } = await import("../../../tooling/cli/src/prisma.js")
      const { sqlTables } = await import("../../../tooling/cli/src/sql-schema.js")
      const ids = objectId === true ? Object.keys(schemaForRun) : objectId || []
      for (const commands of mongoUniqueIndexes(sqlTables(schemaForRun, "mongodb"), ids)) {
        for (const command of commands) {
          await db.$runCommandRaw(command)
        }
      }

      return {
        client: db,
        close,
        open: (generateId?: (table: string) => string) =>
          prismaAdapter(db, { ...options, generateId })({ schema: schemaForRun })
      }
    } catch (error) {
      await close()
      throw error
    }
  }
}
