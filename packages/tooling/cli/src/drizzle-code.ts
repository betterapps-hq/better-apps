// What we change in the Drizzle schema that Better Auth's generator writes, since that's an upstream copy we don't edit.
// Each works on code with and without Prettier's formatting, which an app may not have.
import type { DatabaseSchema, TableSchema } from "better-apps"
import type { DBAdapter } from "./replacements/adapter.js"
import { getDatabaseFieldIndexName } from "./vendor/better-auth/packages/core/src/db/database-index.js"
import { toSnakeCase } from "./vendor/better-auth/packages/core/src/utils/string.js"

type Provider = "pg" | "mysql" | "sqlite"

/** Adds names to the import from one of Drizzle's modules. */
const withImport = (code: string, module: string, ...names: readonly string[]) =>
  code.replace(new RegExp(`import \\{([^}]*)\\} from (["'])${module}\\2`), (line: string, imported: string) => {
    const has = new Set(imported.split(",").flatMap((name) => name.trim() || []))
    const missing = names.filter((name) => !has.has(name))
    return missing.length === 0 ? line : line.replace("{", `{ ${missing.join(", ")},`)
  })

/**
 * Leaves out the `{ mode: "json" }` that MySQL's `text` and `json` columns get for lists and JSON. They take no such
 * option, so the schema failed type checks. Drizzle ignored it, so the columns are the same without it, and the adapter
 * encodes JSON for text columns itself.
 */
const withoutMysqlJsonMode = (code: string) =>
  code.replace(/\b(text|json)\((\s*(["'])[^"']*\3)\s*,\s*\{\s*mode:\s*(["'])json\4\s*,?\s*\}\s*\)/g, "$1($2)")

/** Makes MySQL's dates `datetime` columns, since a `timestamp` can't hold one after January 19, 2038. */
function withMysqlDatetimes(code: string): string {
  const dated = code.replace(/\btimestamp\b(?=\s*[(,}])/g, "datetime")
  // Only a timestamp has `defaultNow`. The clock is in UTC, as Drizzle writes and reads these columns.
  const fixed = dated.replace(/\.defaultNow\(\)/g, ".default(sql`(utc_timestamp(3))`)")
  return fixed === dated ? dated : withImport(fixed, "drizzle-orm", "sql")
}

/** Changes the code of each table on its own. */
function eachTable(code: string, tables: DatabaseSchema, change: (block: string, table: TableSchema) => string) {
  let changed = code
  for (const table of Object.values(tables)) {
    const start = changed.indexOf(`export const ${table.modelName} = `)
    if (start < 0) {
      continue
    }
    const next = changed.indexOf("\nexport const ", start)
    const end = next < 0 ? changed.length : next
    changed = changed.slice(0, start) + change(changed.slice(start, end), table) + changed.slice(end)
  }
  return changed
}

/**
 * Makes MySQL's columns with an index 255 characters long when at most three of an index's columns are text, so an email
 * address or a host name fits. The generator stops at 191, which an index in older versions of MySQL took.
 */
const withMysqlLengths = (code: string, tables: DatabaseSchema) =>
  eachTable(code, tables, (block, { fields, indexes = [] }) => {
    const isText = (name: string) => fields[name]?.type === "string" || Array.isArray(fields[name]?.type)
    return Object.entries(fields).reduce((text, [name, { fieldName = name }]) => {
      const mostText = Math.max(
        0,
        ...indexes.filter((index) => index.fields.includes(name)).map((index) => index.fields.filter(isText).length)
      )
      const length = new RegExp(`(\\b${fieldName}:\\s*varchar\\([^{]*\\{\\s*length:\\s*)191\\b`)
      return mostText > 3 ? text : text.replace(length, "$1255")
    }, block)
  })

/**
 * Names each foreign key after its table and column, such as `btap_comments_comment_thread_id_fk`. Drizzle's own names
 * have the other table and its column too, which is more than MySQL takes. A name that's still too long for a database
 * is cut the way index names are.
 */
function withNamedReferences(code: string, tables: DatabaseSchema, provider: Provider, isCamelCase: boolean): string {
  const nameOf = (name: string) => (isCamelCase ? name : toSnakeCase(name))
  const named = eachTable(code, tables, (block, table) => {
    const keys = Object.entries(table.fields).flatMap(([key, { fieldName = key, references }]) => {
      const other = references && tables[references.model]
      if (!references || !other) {
        return []
      }
      const field = other.fields[references.field]?.fieldName ?? references.field
      const name = getDatabaseFieldIndexName(nameOf(table.modelName), nameOf(fieldName), false).replace(/idx$/, "fk")
      // A table that refers to itself does so by the callback's own argument, since its type isn't known yet.
      const from = other === table ? "table" : other.modelName
      return `foreignKey({ name: "${name}", columns: [table.${fieldName}], foreignColumns: [${from}.${field}] })
        .onDelete("${references.onDelete ?? "cascade"}"),`
    })
    if (keys.length === 0) {
      return block
    }
    const bare = block.replace(
      /\s*\.references\(\s*\(\)\s*=>\s*[\w.]+,\s*\{\s*onDelete:\s*(["'])[^"']*\1\s*,?\s*\}\s*,?\s*\)/g,
      ""
    )
    const list = "(table) => ["
    return bare.includes(list)
      ? bare.replace(list, `${list}\n${keys.join("\n")}`)
      : bare.replace(/,?\s*\);?\s*$/, `, ${list}\n${keys.join("\n")}\n]);\n`)
  })
  return named === code ? code : withImport(named, `drizzle-orm/${provider}-core`, "foreignKey")
}

/** The Drizzle schema with what Better Apps does differently. */
export function finishDrizzleCode(code: string, { options }: DBAdapter, tables: DatabaseSchema): string {
  const { provider, camelCase = false } = options ?? {}
  if (!provider) {
    return code
  }
  const ofProvider =
    provider === "mysql" ? withMysqlLengths(withMysqlDatetimes(withoutMysqlJsonMode(code)), tables) : code
  return withNamedReferences(ofProvider, tables, provider, camelCase)
}
