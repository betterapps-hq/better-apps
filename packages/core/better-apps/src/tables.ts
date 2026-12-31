import type { DatabaseSchema, FieldAttribute, TableSchema } from "@better-apps/core"
import { toSnakeCase } from "@better-apps/core"
import { eventTables } from "./events.js"
import type { BetterAppsFeature } from "./feature.js"

/** What the name of every table starts with, so none of them is called the same as one of the app's own. */
const prefix = "btap"

const camelCase = /^[a-z][A-Za-z0-9]*$/

/** Joins the parts of a table's name in camelCase, such as `btapCommentsThread`. The database has it in snake_case. */
const nameOf = (...parts: readonly string[]) =>
  toSnakeCase(parts.join("_")).replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase())

/** A feature's tables by their models, such as `comments.thread`. Its own names for them are in what they refer to too. */
function tablesOf({ id, schema = {} }: BetterAppsFeature): DatabaseSchema {
  const modelOf = (table: string) => `${id}.${table}`
  const withModel = (table: string, field: FieldAttribute): FieldAttribute => {
    const { references } = field
    if (!references) {
      return field
    }
    if (!Object.hasOwn(schema, references.model)) {
      throw new Error(
        `The "${id}" feature's "${table}" table refers to a "${references.model}" table, which the feature doesn't have.`
      )
    }
    return { ...field, references: { ...references, model: modelOf(references.model) } }
  }
  return Object.fromEntries(
    Object.entries(schema).map(([table, { fields, indexes, disableMigration }]): [string, TableSchema] => {
      if (!camelCase.test(table)) {
        throw new Error(`The "${id}" feature's "${table}" table needs a name in camelCase, such as "eventType".`)
      }
      return [
        modelOf(table),
        {
          modelName: nameOf(prefix, id, table),
          fields: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, withModel(table, field)])),
          indexes,
          disableMigrations: disableMigration
        }
      ]
    })
  )
}

/** The core's own tables, which have no feature in their names. */
const coreTables: DatabaseSchema = Object.fromEntries(
  Object.entries(eventTables).map(([table, { fields, indexes }]) => [
    table,
    { modelName: nameOf(prefix, table), fields, indexes }
  ])
)

/**
 * The tables of every feature by their models, such as `comments.thread`, which is `btap_comments_thread` in the
 * database. The core adds its events, so an app can start listening to them without changing its database.
 */
export function getFeatureTables(features: readonly BetterAppsFeature[]): DatabaseSchema {
  const ids = new Set<string>()
  for (const { id } of features) {
    if (ids.has(id)) {
      throw new Error(`The "${id}" feature is registered more than once.`)
    }
    ids.add(id)
  }
  const tables: DatabaseSchema = Object.assign({}, ...features.map(tablesOf), coreTables)
  const models = new Map<string, string>()
  for (const [model, { modelName }] of Object.entries(tables)) {
    const name = toSnakeCase(modelName)
    const taken = models.get(name)
    if (taken) {
      throw new Error(`The "${taken}" and "${model}" tables would both be called "${name}" in the database.`)
    }
    models.set(name, model)
  }
  return tables
}
