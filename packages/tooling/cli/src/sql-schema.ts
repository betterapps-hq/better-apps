import { maxIdLength, type DatabaseSchema, type FieldAttribute, type TableIndex } from "better-apps"
import { longestText } from "./mysql.js"
import { resolveDatabaseSchemaIndexes } from "./vendor/better-auth/packages/core/src/db/database-index.js"
import { toSnakeCase } from "./vendor/better-auth/packages/core/src/utils/string.js"

export type Provider = "pg" | "mysql" | "sqlite" | "mssql" | "cockroachdb" | "mongodb"
export const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'

export function qualifiedTable(name: string, schemaName?: string) {
  return schemaName ? quote(schemaName) + "." + quote(name) : quote(name)
}

function columnType({ type, bigint }: FieldAttribute): Extract<FieldAttribute["type"], string> | "bigint" {
  if (type === "number" && bigint) {
    return "bigint"
  }
  return typeof type === "string" ? type : "string"
}

function columnsOf(fields: Record<string, FieldAttribute>) {
  const id: FieldAttribute = { type: "string" }
  return Object.entries({ id, ...fields }).map(([key, field]) => ({
    key,
    name: toSnakeCase(field.fieldName ?? key),
    type: columnType(field),
    optional:
      field.required === false ||
      (field.required === undefined && !!field.onUpdate && field.defaultValue === undefined),
    references: field.references,
    sortable: field.sortable
  }))
}

/** Resolve physical names once for both SQL generators, including indexes on renamed fields. */
export function sqlTables(schema: DatabaseSchema, provider: Provider) {
  const tables = Object.values(schema)
    .filter((table) => !table.disableMigrations)
    .map((table) => {
      const tableName = toSnakeCase(table.modelName)
      const columns = columnsOf(table.fields)
      const fields = Object.fromEntries(
        columns.map(({ key, name }) => [key, { type: table.fields[key]?.type ?? ("string" as const), fieldName: name }])
      )
      const indexes: TableIndex[] = [...(table.indexes ?? [])]
      for (const [key, field] of Object.entries(table.fields)) {
        if (field.index || field.unique) {
          indexes.push({ fields: [key], unique: field.unique })
        }
      }
      return { tableName, modelName: table.modelName, fields, columns, indexes }
    })
  const indexes = resolveDatabaseSchemaIndexes(tables)
  return tables.map(({ tableName, modelName, columns, fields }) => {
    const resolved = indexes.get(tableName)!
    const byName = new Map(Object.values(fields).map((field) => [field.fieldName, field]))
    const layout = columns.map((column) => {
      let length: number | undefined
      if ((provider === "mysql" || provider === "mssql") && column.type === "string") {
        const sizes = resolved
          .filter((index) => index.columns.includes(column.name))
          .map((index) =>
            provider === "mssql"
              ? Math.floor(850 / index.columns.length)
              : longestText(index.columns.map((name) => byName.get(name)!))
          )
        if (column.key === "id" || column.references?.field === "id") {
          sizes.push(maxIdLength)
        }
        if (column.sortable || column.references) {
          sizes.push(255)
        }
        if (sizes.length) {
          length = Math.min(...sizes)
        }
      }
      if (provider === "mysql" && column.references?.onDelete === "set default") {
        throw new Error(`MySQL doesn't support ON DELETE SET DEFAULT for "${modelName}.${column.key}".`)
      }
      return { ...column, length }
    })
    return {
      tableName,
      modelName,
      columns: layout,
      indexes: resolved.map((index) => {
        const nullable = index.unique ? layout.filter((c) => c.optional && index.columns.includes(c.name)) : []
        const filter = provider === "mssql" ? nullable.map((c) => quote(c.name) + " IS NOT NULL").join(" AND ") : ""
        return { ...index, nullable, filter }
      })
    }
  })
}

export type SqlTables = ReturnType<typeof sqlTables>

export function referencedColumn(schema: DatabaseSchema, reference: NonNullable<FieldAttribute["references"]>) {
  const target = schema[reference.model]
  if (!target || (reference.field !== "id" && !Object.hasOwn(target.fields, reference.field))) {
    throw new Error(`Unknown reference to "${reference.model}.${reference.field}".`)
  }
  return {
    table: target,
    name: toSnakeCase(target.fields[reference.field]?.fieldName ?? reference.field)
  }
}
