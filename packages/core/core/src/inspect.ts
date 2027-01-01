import type { Row } from "./database.js"
import type { DatabaseSchema, FieldAttribute } from "./schema.js"
import type { SqlProvider } from "./sql-query.js"
import { toSnakeCase } from "./string.js"

// Each query reads the whole namespace once. Index names can differ between schema generators.
function catalog(provider: SqlProvider, schema?: string) {
  if (provider === "sqlite") {
    return [
      `SELECT t.name tbl,c.name col,c.type kind,c."notnull" required,
       (c.dflt_value IS NULL AND NOT (c.pk=1 AND upper(c.type)='INTEGER' AND
         (SELECT count(*) FROM pragma_table_info(t.name) p WHERE p.pk>0)=1)) needsvalue,c.pk pk
     FROM sqlite_schema t JOIN pragma_table_info(t.name) c WHERE t.type='table'`,
      `SELECT t.name tbl,i.name idx,i."unique" uniq,k.name col,k.seqno pos
     FROM sqlite_schema t JOIN pragma_index_list(t.name) i JOIN pragma_index_info(i.name) k
     WHERE t.type='table' AND i.partial=0 ORDER BY k.seqno`
    ] as const
  }
  if (provider === "mssql") {
    return [
      `SELECT t.name tbl,c.name col,TYPE_NAME(c.user_type_id) kind,1-c.is_nullable required,
       CASE WHEN c.default_object_id=0 AND c.is_identity=0 AND c.is_computed=0 AND c.generated_always_type=0
         AND c.system_type_id<>189 THEN 1 ELSE 0 END needsvalue
     FROM sys.tables t JOIN sys.columns c ON t.object_id=c.object_id WHERE t.schema_id=SCHEMA_ID()`,
      `SELECT t.name tbl,i.name idx,i.is_unique uniq,c.name col,k.key_ordinal pos,i.filter_definition
     FROM sys.tables t JOIN sys.indexes i ON t.object_id=i.object_id
     JOIN sys.index_columns k ON k.object_id=t.object_id AND k.index_id=i.index_id
     JOIN sys.columns c ON c.object_id=t.object_id AND k.column_id=c.column_id
     WHERE t.schema_id=SCHEMA_ID() AND (i.has_filter=0 OR i.filter_definition IS NOT NULL) AND i.is_disabled=0 AND k.key_ordinal>0 ORDER BY k.key_ordinal`
    ] as const
  }
  const current = provider === "mysql" ? "database()" : "current_schema()"
  const namespace = schema && provider !== "mysql" ? "'" + schema.replaceAll("'", "''") + "'" : current
  const noDefault =
    provider === "mysql"
      ? "column_default IS NULL AND extra NOT LIKE '%auto_increment%' AND extra NOT LIKE '%GENERATED%'"
      : "column_default IS NULL AND is_identity='NO' AND is_generated='NEVER'"
  const columns = `SELECT table_name AS tbl,column_name AS col,data_type AS kind,
    CASE WHEN is_nullable='NO' THEN 1 ELSE 0 END AS required,
    CASE WHEN ${noDefault} THEN 1 ELSE 0 END AS needsvalue FROM information_schema.columns WHERE table_schema=${namespace}`
  if (provider === "mysql") {
    return [
      columns,
      `SELECT table_name AS tbl,index_name AS idx,1-non_unique AS uniq,
    column_name AS col,seq_in_index AS pos FROM information_schema.statistics
    WHERE table_schema=database() AND sub_part IS NULL ORDER BY seq_in_index`
    ] as const
  }
  if (provider === "cockroachdb") {
    return [
      columns,
      `SELECT table_name AS tbl,index_name AS idx,non_unique='NO' AS uniq,
    column_name AS col,seq_in_index AS pos FROM information_schema.statistics
    WHERE table_schema=${namespace} AND storing='NO' AND implicit='NO' ORDER BY seq_in_index`
    ] as const
  }
  return [
    columns,
    `SELECT t.relname::text tbl,i.relname::text idx,x.indisunique uniq,a.attname::text col,k.pos::int pos
    FROM pg_catalog.pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_class i ON i.oid=x.indexrelid JOIN LATERAL unnest(x.indkey) WITH ORDINALITY AS k(num,pos) ON true
    JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.num
    WHERE n.nspname=${namespace} AND x.indisvalid AND x.indpred IS NULL AND x.indexprs IS NULL AND k.pos<=x.indnkeyatts ORDER BY k.pos`
  ] as const
}

function compatible(field: FieldAttribute, kind: string, provider: SqlProvider) {
  const text = /text|char|string|uuid/.test(kind)
  switch (field.type) {
    case "boolean":
      return /bool|bit|int/.test(kind)
    case "number":
      return /int|numeric|decimal|real|float|double/.test(kind)
    case "date":
      return /time|date/.test(kind) || (provider === "sqlite" && (text || kind.includes("int")))
    case "json":
      return text || kind.includes("json")
    case "number[]":
    case "string[]":
      return provider === "pg" || provider === "cockroachdb"
        ? kind === "array" || kind.endsWith("[]")
        : text || kind.includes("json")
    default:
      return text
  }
}

// SQL Server's generated unique keys exclude just the rows with a null key component.
// Other partial indexes cannot establish uniqueness, or cover an unfiltered lookup.
function nullableKeyFilter(filter: string, columns: string[], fields: Row[]) {
  const predicates = columns
    .filter((name) => fields.some((field) => field.col === name && Number(field.required) === 0))
    .map((name) => "[" + name.replaceAll("]", "]]") + "] IS NOT NULL")
  const actual = filter.slice(1, -1).split(" AND ")
  return (
    filter.startsWith("(") &&
    filter.endsWith(")") &&
    actual.length === predicates.length &&
    predicates.every((p) => actual.includes(p))
  )
}

export function missingIndexes(
  table: string,
  expected: { columns: string[]; unique: boolean }[],
  actual: { columns: string[]; unique: boolean; filter?: string }[]
) {
  return expected
    .filter(
      (index) =>
        !actual.some(
          (item) =>
            (!item.filter || index.unique) &&
            (!index.unique || (item.unique && item.columns.length === index.columns.length)) &&
            index.columns.every((name, i) => name === item.columns[i])
        )
    )
    .map((index) => `Missing ${index.unique ? "unique " : ""}index on ${table} (${index.columns.join(", ")}).`)
}

export function expectedIndexes(table: DatabaseSchema[string], name: (key: string) => string) {
  const indexes = (table.indexes ?? []).map((index) => ({ columns: index.fields.map(name), unique: !!index.unique }))
  for (const [key, field] of Object.entries(table.fields)) {
    if (field.index || field.unique) {
      indexes.push({ columns: [name(key)], unique: !!field.unique })
    }
  }
  return indexes
}

/** Check the configured namespace through read-only catalog queries. */
export async function verifySqlSchema(
  schema: DatabaseSchema,
  provider: SqlProvider,
  read: (sql: string, keys: string[]) => Promise<Row[]>,
  schemaName?: string,
  physical?: (table: string, column?: string) => string
): Promise<string[]> {
  const [columnSql, indexSql] = catalog(provider, schemaName)
  const columns = await read(columnSql, ["tbl", "col", "kind", "required", "needsvalue", "pk"]),
    indexes = await read(indexSql, [
      "tbl",
      "idx",
      "uniq",
      "col",
      "pos",
      ...(provider === "mssql" ? ["filter_definition"] : [])
    ])
  const issues: string[] = []
  for (const table of Object.values(schema)) {
    if (table.disableMigrations) {
      continue
    }
    const name = physical?.(table.modelName) ?? toSnakeCase(table.modelName)
    const key = (k: string) => {
      const column = table.fields[k]?.fieldName ?? k
      return physical?.(table.modelName, column) ?? toSnakeCase(column)
    }
    const fields = columns.filter((c) => c.tbl === name)
    if (!fields.length) {
      issues.push("Missing table " + name + ".")
      continue
    }
    for (const [k, field] of Object.entries({ id: { type: "string" } as FieldAttribute, ...table.fields })) {
      const column = key(k),
        actual = fields.find((row) => row.col === column),
        label = name + "." + column
      if (!actual) {
        issues.push("Missing column " + label + ".")
        continue
      }
      if (!compatible(field, String(actual.kind).toLowerCase(), provider)) {
        issues.push(`Incompatible column ${label}. Expected ${String(field.type)}, found ${String(actual.kind)}.`)
      }
      const optional =
        field.required === false ||
        (field.required === undefined && !!field.onUpdate && field.defaultValue === undefined)
      if (optional && Number(actual.required)) {
        issues.push("Column " + label + " must accept null.")
      }
      if (!optional && !Number(actual.required) && !Number(actual.pk)) {
        issues.push("Column " + label + " allows null.")
      }
    }
    // Like Better Auth's schema diff, report columns that would reject an otherwise valid insert.
    const written = new Set(["id", ...Object.keys(table.fields)].map(key))
    const extra = fields
      .filter((field) => Number(field.required) && Number(field.needsvalue) && !written.has(String(field.col)))
      .map((field) => String(field.col))
    for (const column of extra.sort()) {
      issues.push(`Unexpected required column ${name}.${column}.`)
    }
    const found = new Map<string, { columns: string[]; unique: boolean; filter?: string }>()
    for (const row of indexes.filter((i) => i.tbl === name)) {
      const item = found.get(String(row.idx)) ?? {
        columns: [],
        unique: !!Number(row.uniq),
        filter: row.filter_definition ? String(row.filter_definition) : undefined
      }
      item.columns.push(String(row.col))
      found.set(String(row.idx), item)
    }
    if (
      fields.some((c) => c.col === key("id") && Number(c.pk) === 1) &&
      fields.filter((c) => Number(c.pk) > 0).length === 1
    ) {
      found.set("primary key", { columns: [key("id")], unique: true })
    }
    issues.push(
      ...missingIndexes(
        name,
        [{ columns: [key("id")], unique: true }, ...expectedIndexes(table, key)],
        [...found.values()].filter(
          (item) => !item.filter || (item.unique && nullableKeyFilter(item.filter, item.columns, fields))
        )
      )
    )
  }
  return issues
}
