import type { ColumnSort, ColumnWhere } from "./adapter.js"
import { toSnakeCase } from "./string.js"

// Only identifiers from the declared schema enter the SQL. Every value uses a positional parameter.
export type SqlProvider = "pg" | "sqlite" | "mysql" | "mssql" | "cockroachdb"

export function identifiers(provider: SqlProvider) {
  const delimiter = provider === "mysql" ? "`" : '"'
  const quote = (name: string) => delimiter + name.replaceAll(delimiter, delimiter + delimiter) + delimiter
  return { quote, column: (name: string) => quote(toSnakeCase(name)) }
}

export const conjunction = (items: string[]) => (items.length ? "(" + items.join(" AND ") + ")" : "1=1")
export const alternatives = (items: string[]) => (items.length ? "(" + items.join(" OR ") + ")" : "1=0")

export function statement(provider: SqlProvider, schemaName?: string, prefix = "@") {
  const { quote, column } = identifiers(provider)
  const parameters: unknown[] = []
  const bind = (value: unknown) => {
    if (provider !== "pg" && value instanceof Date) {
      const iso = value.toISOString()
      const stamp = provider === "mssql" ? iso.slice(0, -1) : iso.replace("T", " ").replace("Z", "")
      parameters.push(provider === "sqlite" ? iso : stamp)
    } else {
      parameters.push(value)
    }
    if (provider === "pg") {
      return "$" + parameters.length
    }
    return provider === "mssql" ? prefix + parameters.length : "?"
  }
  const table = (name: string) => (schemaName ? quote(schemaName) + "." + column(name) : column(name))
  const field = (alias: string, name: string) => alias + "." + column(name)
  function filter(where: ColumnWhere[], depth = 0): string {
    const alias = "t" + depth
    function clause(w: ColumnWhere): string {
      if (w.type === "anyOf") {
        return alternatives(w.lists.map((list) => filter(list, depth)))
      }
      const left = field(alias, w.column)
      if (w.type === "related") {
        const related = "t" + (depth + 1)
        return `EXISTS (SELECT 1 FROM ${table(w.table)} ${related} WHERE ${field(related, w.relatedColumn)}=${left} AND ${filter(w.where, depth + 1)})`
      }
      if (w.type === "json") {
        return alternatives(
          w.values.map((value) => {
            if (provider === "pg") {
              return `(${left}::jsonb -> ${bind(w.path)}::text)=${bind(JSON.stringify(value))}::jsonb`
            }
            if (provider === "mssql") {
              const numeric = typeof value === "number"
              const type = { number: 2, boolean: 3, string: 1 }[typeof value as "number" | "boolean" | "string"]
              const item = numeric ? "TRY_CONVERT(float,j.[value])" : "j.[value] COLLATE Latin1_General_100_BIN2"
              return `EXISTS (SELECT 1 FROM OPENJSON(${left}) j WHERE j.[key]=${bind(w.path)} AND j.[type]=${type} AND ${item}=${bind(numeric ? value : String(value))})`
            }
            const path = `$."${w.path}"`
            if (provider === "mysql") {
              return `JSON_EXTRACT(${left}, ${bind(path)})=CAST(${bind(JSON.stringify(value))} AS JSON)`
            }
            // SQLite extracts booleans as integers. Check the JSON type before comparing.
            const type = `json_type(${left}, ${bind(path)})`
            if (typeof value === "boolean") {
              return type + "=" + bind(String(value))
            }
            const types = typeof value === "number" ? "('integer','real')" : "('text')"
            return `(${type} IN ${types} AND json_extract(${left}, ${bind(path)})=${bind(value)})`
          })
        )
      }
      const { value, operator } = w
      if (value === null) {
        return left + (operator === "ne" ? " IS NOT NULL" : " IS NULL")
      }
      const insensitive =
        w.mode === "insensitive" &&
        (typeof value === "string" || (Array.isArray(value) && value.every((v) => typeof v === "string")))
      const pgJson = provider === "pg" && w.isJson
      // Keep JSON quotes so the string "1" stays distinct from the number 1. PostgreSQL's lower needs text.
      const lower = (expression: string) => (pgJson ? `lower(${expression}::jsonb::text)` : `lower(${expression})`)
      const key = insensitive ? lower(left) : left
      function param(v: unknown) {
        // PostgreSQL drivers otherwise bind a JSON array as a native SQL array.
        if (pgJson && v !== null) {
          const json = bind(JSON.stringify(v))
          return insensitive ? lower(json) : json + "::jsonb"
        }
        if (provider === "mssql" && typeof v === "string") {
          const arg = bind(v)
          return (insensitive ? "lower(" + arg + ")" : arg) + " COLLATE Latin1_General_100_BIN2"
        }
        if (insensitive) {
          return lower(bind(v))
        }
        // Applying COLLATE to an indexed MySQL column can force a full scan. Collate the parameter instead.
        return bind(v) + (provider === "mysql" && typeof v === "string" ? " COLLATE utf8mb4_bin" : "")
      }
      if (operator === "in" || operator === "not_in") {
        const items = value as unknown[]
        if (!items.length) {
          return operator === "in" ? "1=0" : "1=1"
        }
        if (provider === "sqlite" && items.length > 50 && !insensitive) {
          return (
            key +
            (operator === "in" ? " IN " : " NOT IN ") +
            "(SELECT value FROM json_each(" +
            bind(JSON.stringify(items)) +
            "))"
          )
        }
        if (w.isJson && !insensitive && provider === "mysql") {
          // MySQL does not support IN for JSON. The factory has encoded each candidate separately.
          const matches = alternatives(items.map((item) => `CAST(${left} AS JSON) = CAST(${bind(item)} AS JSON)`))
          return operator === "in" ? matches : "NOT " + matches
        }
        // PostgreSQL defines equality for jsonb, but an existing column may be json.
        const target = pgJson && !insensitive ? left + "::jsonb" : key
        return target + (operator === "in" ? " IN (" : " NOT IN (") + items.map(param).join(",") + ")"
      }
      if (operator === "contains" || operator === "starts_with" || operator === "ends_with") {
        // SQLite LIKE ignores ASCII case even under a binary collation.
        if (provider === "sqlite") {
          if (operator === "ends_with") {
            return `substr(${key}, length(${key})-length(${param(value)})+1)=${param(value)}`
          }
          return `instr(${key}, ${param(value)})` + (operator === "contains" ? ">0" : "=1")
        }
        const text = String(value).replace(provider === "mssql" ? /[!%_[]/g : /[!%_]/g, "!$&")
        return (
          key +
          " LIKE " +
          param((operator === "starts_with" ? "" : "%") + text + (operator === "ends_with" ? "" : "%")) +
          " ESCAPE '!'"
        )
      }
      const op = { eq: "=", ne: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" }[operator]
      return key + op + param(value)
    }
    // Anonymous placeholders must be bound in SQL order, including regrouped OR terms.
    const and = where.filter((w) => w.connector !== "OR").map(clause)
    const or = where.filter((w) => w.connector === "OR").map(clause)
    if (or.length) {
      and.push(alternatives(or))
    }
    return conjunction(and)
  }
  function cursor(sort: ColumnSort[], after: unknown[]) {
    return alternatives(
      sort.map(({ column: name, direction }, i) => {
        const prefix = sort.slice(0, i).map((item, j) => field("t0", item.column) + "=" + bind(after[j]))
        return conjunction([...prefix, field("t0", name) + (direction === "asc" ? ">" : "<") + bind(after[i])])
      })
    )
  }
  return { parameters, bind, table, filter, cursor }
}
