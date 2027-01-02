import type { DatabaseSchema } from "better-apps"
import { sqlTables, qualifiedTable, quote, referencedColumn, type Provider } from "./sql-schema"
import { toSnakeCase } from "./vendor/better-auth/packages/core/src/utils/string"

const types = {
  pg: {
    string: "text",
    number: "integer",
    bigint: "bigint",
    boolean: "boolean",
    // Direct driver reads and JSON-aggregated joins must preserve the same instant in every time zone.
    date: "timestamptz(3)",
    json: "jsonb",
    "string[]": "text[]",
    "number[]": "integer[]"
  },
  sqlite: {
    string: "text",
    number: "integer",
    bigint: "integer",
    boolean: "integer",
    date: "text",
    json: "text",
    "string[]": "text",
    "number[]": "text"
  },
  mssql: {
    string: "nvarchar(max)",
    number: "int",
    bigint: "bigint",
    boolean: "bit",
    date: "datetime2(3)",
    json: "nvarchar(max)",
    "string[]": "nvarchar(max)",
    "number[]": "nvarchar(max)"
  },
  mysql: {
    string: "longtext",
    number: "int",
    bigint: "bigint",
    boolean: "boolean",
    date: "datetime(3)",
    json: "json",
    "string[]": "longtext",
    "number[]": "longtext"
  }
}
const deleteActions = {
  cascade: "CASCADE",
  restrict: "RESTRICT",
  "no action": "NO ACTION",
  "set null": "SET NULL",
  "set default": "SET DEFAULT"
}

/** SQLite needs inline references. Other databases can add them after all tables and unique indexes exist. */
export function kyselySchema(schema: DatabaseSchema, provider: Provider, schemaName?: string, managed = false) {
  if (provider === "mongodb") {
    throw new Error("Kysely requires a SQL database.")
  }
  const statements: string[] = []
  const constraints: string[] = []
  const existing: string[] = []
  const guard = managed ? "IF NOT EXISTS " : ""
  const identifier = provider === "mysql" ? (name: string) => "`" + name.replaceAll("`", "``") + "`" : quote
  const table = (name: string) => (schemaName ? qualifiedTable(name, schemaName) : identifier(name))
  if (schemaName) {
    statements.push(`CREATE SCHEMA IF NOT EXISTS ${quote(schemaName)};`)
  }
  for (const { tableName, columns, indexes } of sqlTables(schema, provider)) {
    const from = table(tableName)
    const fresh = "new_table_" + existing.length
    if (managed && provider === "pg") {
      existing.push(`${fresh} boolean := to_regclass('${from.replaceAll("'", "''")}') IS NULL;`)
    }
    const definitions = columns.map(({ key, name, type, length, optional, references }) => {
      let storage = types[provider === "cockroachdb" ? "pg" : provider][type]
      if (provider === "cockroachdb" && (type === "number" || type === "number[]")) {
        storage = type === "number" ? "int4" : "int4[]"
      }
      if (length) {
        storage = `${provider === "mssql" ? "n" : ""}varchar(${length})`
      }
      let definition = identifier(name) + " " + storage
      if (key === "id") {
        definition += provider === "sqlite" ? " PRIMARY KEY NOT NULL" : " PRIMARY KEY"
      } else if (!optional) {
        definition += " NOT NULL"
      }
      if (references) {
        const target = referencedColumn(schema, references)
        const to = table(toSnakeCase(target.table.modelName))
        const action =
          provider === "mssql" && references.onDelete === "restrict"
            ? "NO ACTION"
            : deleteActions[references.onDelete ?? "cascade"]
        const reference = `REFERENCES ${to} (${identifier(target.name)}) ON DELETE ${action}`
        if (provider === "sqlite") {
          definition += " " + reference
        } else {
          const add = `ALTER TABLE ${from} ADD FOREIGN KEY (${identifier(name)}) ${reference};`
          constraints.push(managed ? `IF ${fresh} THEN ${add} END IF;` : add)
        }
      }
      return definition
    })
    const options = provider === "mysql" ? " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin" : ""
    statements.push(`CREATE TABLE ${guard}${from} (\n  ${definitions.join(",\n  ")}\n)${options};`)
    for (const index of indexes) {
      statements.push(
        `CREATE ${index.unique ? "UNIQUE " : ""}INDEX ${guard}${identifier(index.name)} ON ${from} (${index.columns.map(identifier).join(", ")})${index.filter ? " WHERE " + index.filter : ""};`
      )
    }
  }
  const sql = [...statements, ...constraints].join("\n\n") + "\n"
  if (!managed || !constraints.length) {
    return sql
  }
  // Existing app migrations may already have created these tables and their foreign keys.
  const block = `DECLARE\n${existing.join("\n")}\nBEGIN\n${sql}END;`
  return `DO '${block.replaceAll("'", "''")}';\n`
}
