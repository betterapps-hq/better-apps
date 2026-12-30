import { getFeatureTables, type BetterAppsOptions, type DatabaseSchema } from "better-apps"
import { finishDrizzleCode } from "./drizzle-code.js"
import type { DBAdapter } from "./replacements/adapter.js"
import prettier from "./replacements/prettier.js"
import { generateDrizzleSchema } from "./vendor/better-auth/packages/cli/src/generators/drizzle.js"
import type { SchemaGenerator, SchemaGeneratorResult } from "./vendor/better-auth/packages/cli/src/generators/types.js"

export type { SchemaGeneratorResult }

/** A generator of Better Auth's, and what we change in the code it writes. */
interface Generator {
  generate: SchemaGenerator
  finish(code: string, adapter: DBAdapter, tables: DatabaseSchema): string
}

const generators: Record<string, Generator> = {
  drizzle: { generate: generateDrizzleSchema, finish: finishDrizzleCode }
}

/** Options for generating the schema of tables that are known already. */
export interface GenerateTablesOptions extends Pick<BetterAppsOptions, "database"> {
  /** The tables, as an adapter gets them. */
  tables: DatabaseSchema
  /** Path of the schema file to write. The default is `./better-apps-schema.ts`. */
  file?: string | undefined
}

/** Options for generating the features' schema. */
export interface GenerateSchemaOptions extends BetterAppsOptions, Pick<GenerateTablesOptions, "file"> {}

/** Generates the ORM schema for some tables. Writing the result to disk is up to the caller. */
export async function generateTables({
  file = "./better-apps-schema.ts",
  database,
  tables
}: GenerateTablesOptions): Promise<SchemaGeneratorResult> {
  // Each adapter's options hold its own configuration, in the shape the generator for its id reads.
  const adapter = database({ schema: tables }) as DBAdapter
  const generator = generators[adapter.id]
  if (!generator) {
    throw new Error(
      `Better Apps can't generate a schema for the "${adapter.id}" adapter. Supported adapters: ${Object.keys(generators).join(", ")}.`
    )
  }
  const result = await generator.generate({ adapter, options: { tables }, file })
  const { code } = result
  const finished = code && generator.finish(code, adapter, tables)
  return finished === code ? result : { ...result, code: await prettier.format(finished!, { parser: "typescript" }) }
}

/** Generates the ORM schema for the features' tables. Writing the result to disk is up to the caller. */
export async function generateSchema({ features, ...options }: GenerateSchemaOptions): Promise<SchemaGeneratorResult> {
  return generateTables({ ...options, tables: getFeatureTables(features) })
}
