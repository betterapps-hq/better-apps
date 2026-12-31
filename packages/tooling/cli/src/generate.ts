import { existsSync } from "node:fs"
import { getFeatureTables, type BetterAppsOptions, type DatabaseSchema } from "better-apps"
import { finishDrizzleCode } from "./drizzle-code.js"
import { kyselySchema } from "./kysely.js"
import { prismaSchema } from "./prisma.js"
import type { DBAdapter } from "./replacements/adapter.js"
import prettier from "./replacements/prettier.js"
import type { Provider } from "./sql-schema.js"
import { sqlServerSchema } from "./sql-server.js"
import { generateDrizzleSchema } from "./vendor/better-auth/packages/cli/src/generators/drizzle.js"
import type { SchemaGeneratorResult } from "./vendor/better-auth/packages/cli/src/generators/types.js"

export type { SchemaGeneratorResult }

async function drizzleSchema(adapter: DBAdapter, tables: DatabaseSchema, file: string) {
  const result = await generateDrizzleSchema({ adapter, options: { tables }, file })
  const { code } = result
  const finished = code && finishDrizzleCode(code, adapter, tables)
  return finished === code ? result : { ...result, code: await prettier.format(finished!, { parser: "typescript" }) }
}

/** Options for generating the schema of tables that are known already. */
export interface GenerateTablesOptions extends Pick<BetterAppsOptions, "database"> {
  /** The tables, as an adapter gets them. */
  tables: DatabaseSchema
  /** Path of the schema file to write. The adapter chooses the default file name. */
  file?: string | undefined
}

/** Options for generating the features' schema. */
export interface GenerateSchemaOptions extends BetterAppsOptions, Pick<GenerateTablesOptions, "file"> {}

/** Generates the ORM schema for some tables. Writing the result to disk is up to the caller. */
export async function generateTables({
  file,
  database,
  tables
}: GenerateTablesOptions): Promise<SchemaGeneratorResult> {
  // Each adapter's options hold its own configuration, in the shape the generator for its id reads.
  const adapter = database({ schema: tables })
  const {
    schemaName,
    provider = "pg",
    objectId
  } = (adapter.options ?? {}) as { provider?: Provider; schemaName?: string; objectId?: string[] }
  const schemaProblems: string[] = []
  if (provider === "mssql") {
    tables = sqlServerSchema(tables, schemaProblems)
  }
  switch (adapter.id) {
    case "drizzle":
      return drizzleSchema(adapter as DBAdapter, tables, file ?? "./better-apps-schema.ts")
    case "kysely": {
      const fileName = file ?? "./better-apps-schema.sql"
      return {
        fileName,
        code: kyselySchema(tables, provider, schemaName),
        schemaProblems,
        overwrite: existsSync(fileName)
      }
    }
    case "prisma": {
      const fileName = file ?? "./prisma/better-apps.prisma"
      return {
        fileName,
        ...prismaSchema(tables, provider, schemaName, objectId, schemaProblems),
        overwrite: existsSync(fileName)
      }
    }
    default:
      throw new Error(
        `Better Apps can't generate a schema for the "${adapter.id}" adapter. Use Drizzle, Kysely or Prisma.`
      )
  }
}

/** Generates the ORM schema for the features' tables. Writing the result to disk is up to the caller. */
export async function generateSchema({ features, ...options }: GenerateSchemaOptions): Promise<SchemaGeneratorResult> {
  return generateTables({ ...options, tables: getFeatureTables(features) })
}
