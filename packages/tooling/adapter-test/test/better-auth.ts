import type { DatabaseAdapter, DatabaseSchema } from "@better-apps/core"
import { caseInsensitiveTestSuite, normalTestSuite, testAdapter, uuidTestSuite } from "@better-auth/test-utils/adapter"
import type { BetterAuthOptions, DBAdapter } from "better-auth"
import { getAuthTables } from "better-auth/db"
import { afterAll } from "vite-plus/test"

interface Fixture {
  open(generateId?: (model?: string) => string): DatabaseAdapter
  close?(): void | Promise<void>
}

function generator(options: BetterAuthOptions) {
  const generate = options.advanced?.database?.generateId
  if (typeof generate !== "function") {
    return undefined
  }
  return (model?: string) => {
    const id = model && generate({ model })
    if (!id) {
      throw new Error("Adapter tests require a generated string ID.")
    }
    return id
  }
}

export async function betterAuthTests(id: string, setup: (schema: DatabaseSchema) => Fixture | Promise<Fixture>) {
  let fixture: Fixture | undefined
  let current: { options: BetterAuthOptions; db: DatabaseAdapter } | undefined
  afterAll(async () => fixture?.close?.())

  const suite = await testAdapter({
    async runMigrations(options) {
      const previous = fixture
      fixture = undefined
      current = undefined
      await previous?.close?.()
      const schema = getAuthTables(options) as DatabaseSchema
      // Better Auth creates by logical key but may read by mapped name. Generate each table once.
      for (const table of Object.values(schema)) {
        if (!Object.hasOwn(schema, table.modelName)) {
          Object.defineProperty(schema, table.modelName, { value: table })
        }
      }
      fixture = await setup(schema)
    },
    adapter: () => (options) => {
      // The runner reads metadata during collection, then requests a handle for each operation.
      if (fixture && current?.options !== options) {
        current = { options, db: fixture.open(generator(options)) }
      }
      const db = current?.db
      return {
        ...db,
        id,
        options: undefined,
        async transaction() {
          throw new Error("These suites do not support interactive transactions.")
        },
        async delete(input: Parameters<DBAdapter["delete"]>[0]) {
          if (!db) {
            throw new Error("Run the schema migration before cleaning up rows.")
          }
          await db.consumeOne(input)
        }
      } as DBAdapter
    },
    tests: [caseInsensitiveTestSuite(), normalTestSuite(), uuidTestSuite()]
  })
  suite.execute()
}
