import { sqlServerInserts } from "./mssql-inserts.js"
export { jsonInsertBatches } from "./json-inserts.js"
import { verifySqlSchema } from "./inspect.js"
export { verifySqlSchema } from "./inspect.js"
import {
  createAdapterFactory,
  hideQueryValues,
  type AdapterDriver,
  type DatabaseAdapterFactory,
  type Row,
  joinedRows,
  type ColumnJoin,
  type ColumnWrite,
  transactionBatch
} from "./adapter.js"
import { identifiers, statement, alternatives, type SqlProvider } from "./sql-query.js"

export { transactionWrite } from "./batch.js"
export type { SqlProvider }
export interface SqlOptions {
  /** Generates a missing string ID for the mapped table. Defaults to a random UUID. */
  generateId?: ((table: string) => string) | undefined
  /** Defaults to PostgreSQL. */
  provider?: SqlProvider
  /** PostgreSQL namespace. SQLite and MySQL use the connected database. */
  schemaName?: string
}

/** An execution context supplied by a client integration. */
export interface SqlConnection {
  /** SQLite clients that send a list of statements as one atomic request. */
  sqliteBatch?(
    queries: readonly unknown[],
    statements: { sql: string; parameters: unknown[] }[],
    conditional: boolean
  ): Promise<{ results: Row[] }[] | false>
  /** ORM relation reads can delegate unsupported predicates to the SQL planner. */
  readRelations?(
    input: Parameters<AdapterDriver["findMany"]>[0],
    schema: import("./schema.js").DatabaseSchema
  ): Promise<Row[]> | undefined
  parameterPrefix?: "@" | "@P"
  query(sql: string, parameters: unknown[]): Promise<Row[]>
  execute(sql: string, parameters: unknown[]): Promise<number>
  transaction<T>(run: (tx: SqlConnection) => Promise<T>): Promise<T>
  /** Use the client’s native nested transaction when it manages savepoints. */
  savepoint?: SqlConnection["transaction"]
  bind(tx: object): SqlConnection
  /** The underlying ORM transaction, for application writes. */
  client: object
}

export type * from "./database.js"
export type * from "./schema.js"

// A failed conditional batch inside the caller's transaction must roll back only its own writes.
function nested(db: SqlConnection, mssql: boolean): SqlConnection {
  if (db.savepoint) {
    return { ...db, transaction: db.savepoint }
  }
  return {
    ...db,
    async transaction<T>(run: (tx: SqlConnection) => Promise<T>) {
      const name = "batch_" + crypto.randomUUID().replaceAll("-", "").slice(0, 26)
      await db.execute((mssql ? "SAVE TRANSACTION " : "SAVEPOINT ") + name, [])
      try {
        const result = await run(db)
        if (!mssql) {
          await db.execute("RELEASE SAVEPOINT " + name, [])
        }
        return result
      } catch (error) {
        await db.execute((mssql ? "ROLLBACK TRANSACTION " : "ROLLBACK TO SAVEPOINT ") + name, [])
        if (!mssql) {
          await db.execute("RELEASE SAVEPOINT " + name, [])
        }
        throw error
      }
    }
  }
}

function orderedRows(data: Row[], rows: Row[]) {
  const byId = new Map(rows.map((row) => [row.id, row]))
  return data.map((row) => {
    const created = byId.get(row.id)
    if (!created) {
      throw new Error("Could not read back an inserted row.")
    }
    return created
  })
}

type Select = Parameters<AdapterDriver["findMany"]>[0]
type Query = ReturnType<typeof statement>

/** Creates an adapter for SQL tables using snake case and the declared schema. */
export function sqlAdapter(id: string, connection: SqlConnection, options: SqlOptions = {}): DatabaseAdapterFactory {
  const provider = options.provider === "cockroachdb" ? "pg" : (options.provider ?? "pg")
  const mssql = provider === "mssql"
  if ((options.provider ?? "pg") !== "pg" && options.schemaName) {
    throw new Error("Only PostgreSQL supports schemaName. Select the database on the client connection.")
  }
  const { column, quote } = identifiers(provider)
  return ({ schema }) => {
    const tables = new Map(Object.values(schema).map((table) => [table.modelName, table]))
    const columns = new Map(
      Object.values(schema).map((t) => [
        t.modelName,
        ["id", ...Object.entries(t.fields).map(([name, field]) => field.fieldName ?? name)]
      ])
    )
    let supportsOpenJson: boolean | undefined
    const jsonColumns = new Map(
      Object.values(schema).map((t) => [
        t.modelName,
        new Set(
          Object.entries(t.fields)
            .filter(([, f]) => f.type === "json")
            .map(([k, f]) => f.fieldName ?? k)
        )
      ])
    )
    // SQLite and MySQL clients may decode a JSON column before the factory sees it.
    // Read it as text so even a JSON string like "123" is decoded exactly once.
    function projectedValue(table: string, name: string, alias: string) {
      const value = alias + column(name)
      if ((provider === "sqlite" || provider === "mysql") && jsonColumns.get(table)?.has(name)) {
        return `CAST(${value} AS ${provider === "mysql" ? "CHAR" : "TEXT"})`
      }
      return value
    }
    function projection(table: string, select?: string[], alias = "") {
      const names = select?.length ? select : columns.get(table)!
      return names.map((name) => projectedValue(table, name, alias) + " AS " + quote(name)).join(",")
    }
    function valueOf(q: Query, table: string, name: string, value: unknown) {
      if (provider !== "pg") {
        return q.bind(value)
      }
      const fields = tables.get(table)!.fields
      const type = (fields[name] ?? Object.values(fields).find((f) => f.fieldName === name))?.type
      if (value !== null && type === "json") {
        return q.bind(JSON.stringify(value)) + "::jsonb"
      }
      if (Array.isArray(value) && (type === "string[]" || type === "number[]")) {
        const cast = type === "string[]" ? "text[]" : "integer[]"
        return "ARRAY(SELECT jsonb_array_elements_text(" + q.bind(JSON.stringify(value)) + "::jsonb))::" + cast
      }
      return q.bind(value)
    }
    function driver(db: SqlConnection): AdapterDriver {
      const query = () => statement(provider, options.schemaName, db.parameterPrefix)
      async function run(q: Query, sql: string, session = db) {
        try {
          return await session.query(sql, q.parameters)
        } catch (error) {
          hideQueryValues(error)
          throw error
        }
      }
      async function execute(q: Query, sql: string, session = db) {
        try {
          return await session.execute(sql, q.parameters)
        } catch (error) {
          hideQueryValues(error)
          throw error
        }
      }
      function joinProjection({ from, to, table, limit }: ColumnJoin, q: Query, i: number) {
        const alias = quote("__relation_" + i)
        if (!limit) {
          return "NULL AS " + alias
        }
        const target = `FROM ${q.table(table)} j WHERE j.${column(to)}=t0.${column(from)}`
        const names = columns.get(table)!
        if (mssql) {
          return `(SELECT TOP (${limit}) ${projection(table, undefined, "j.")} ${target} FOR JSON PATH, INCLUDE_NULL_VALUES) AS ${alias}`
        }
        const page = `(SELECT ${names.map(column).join(",")} ${target} LIMIT ${limit}) related`
        const values = names.map((name) => projectedValue(table, name, "related.")).join(",")
        if (provider === "pg") {
          return `(SELECT json_agg(json_build_array(${values})) FROM ${page}) AS ${alias}`
        }
        const agg = provider === "mysql" ? "JSON_ARRAYAGG" : "json_group_array"
        return `(SELECT ${agg}(json_array(${values})) FROM ${page}) AS ${alias}`
      }
      // CockroachDB can execute a correlated LIMIT as a separate scan for every candidate parent.
      // Materialize the requested page once, then rank and group only its children.
      function cockroachPage(q: Query, page: string, fields: string, joins: ColumnJoin[], order: string) {
        const sources: string[] = []
        const projected = [fields]
        for (const [i, join] of joins.entries()) {
          const childKey = column(join.to),
            parentKey = column(join.from)
          const names = columns.get(join.table)!.map(column)
          const rows = `SELECT c.*,row_number() OVER (PARTITION BY c.${childKey}) AS __child_rank
            FROM ${q.table(join.table)} c WHERE c.${childKey} IN (SELECT ${parentKey} FROM __page)`
          sources.push(`LEFT JOIN (
            SELECT ${childKey} AS parent_id,json_agg(json_build_array(${names.join(",")})) AS items
            FROM (${rows}) ranked WHERE __child_rank <= ${join.limit} GROUP BY ${childKey}
          ) j${i} ON j${i}.parent_id=t0.${parentKey}`)
          projected.push(`j${i}.items AS ${quote("__relation_" + i)}`)
        }
        return (
          `WITH __page AS MATERIALIZED (${page}) SELECT ${projected.join(",")} FROM __page t0 ${sources.join(" ")}` +
          (order ? " ORDER BY " + order : "")
        )
      }
      async function readPage(q: Query, sql: string, joins: ColumnJoin[]) {
        const rows = await run(q, sql)
        if (!joins.length) {
          return rows
        }
        return rows.map((row) => {
          const related = joins.map(({ table }, i) => {
            const raw = row["__relation_" + i]
            const data: unknown[] = typeof raw === "string" ? JSON.parse(raw) : ((raw as unknown[] | null) ?? [])
            if (mssql) {
              return data as Row[]
            }
            const names = columns.get(table)!
            return data.map((values) =>
              Object.fromEntries(names.map((name, index) => [name, (values as unknown[])[index]]))
            )
          })
          return Object.assign(row, { [joinedRows]: related })
        })
      }
      async function select(input: Select) {
        const { joins = [], table, where, select: fields, sortBy, matchAny, after, limit, offset, distinct } = input
        const q = query()
        if (limit === 0) {
          return []
        }
        const native = joins.length ? db.readRelations?.(input, schema) : undefined
        if (native) {
          try {
            return await native
          } catch (error) {
            hideQueryValues(error)
            throw error
          }
        }
        const order =
          sortBy.map((key) => "t0." + column(key.column) + (key.direction === "desc" ? " DESC" : " ASC")).join(",") ||
          (mssql && (distinct || limit !== undefined || offset !== undefined) ? "(SELECT NULL)" : "")
        let conditions = q.filter(where)
        if (matchAny) {
          conditions += " AND " + alternatives(matchAny.map((list) => q.filter(list)))
        }
        let source = q.table(table) + " t0"
        if (distinct) {
          const key = "t0." + column(distinct)
          const rank = `row_number() OVER (PARTITION BY ${key} ${order ? "ORDER BY " + order : ""})`
          source = `(SELECT t0.*, ${rank} AS __row_rank FROM ${source} WHERE ${conditions}) t0`
          conditions = `(${key} IS NULL OR t0.__row_rank=1)`
        }
        if (after) {
          conditions += " AND " + q.cursor(sortBy, after)
        }
        const materialize = options.provider === "cockroachdb" && joins.length > 0
        const selected = projection(table, fields, "t0.")
        const projectionSql = materialize
          ? "t0.*"
          : [selected, ...joins.map((join, i) => joinProjection(join, q, i))].join(",")
        let sql = `SELECT ${projectionSql} FROM ${source} WHERE ${conditions}`
        if (order) {
          sql += " ORDER BY " + order
        }
        if (mssql) {
          if (limit !== undefined || offset !== undefined) {
            sql += " OFFSET " + q.bind(offset ?? 0) + " ROWS"
          }
          if (limit !== undefined) {
            sql += " FETCH NEXT " + q.bind(limit) + " ROWS ONLY"
          }
          return readPage(q, sql, joins)
        }
        if (limit !== undefined) {
          sql += " LIMIT " + q.bind(limit)
        }
        if (offset !== undefined && limit === undefined && provider !== "pg") {
          sql += provider === "mysql" ? " LIMIT 18446744073709551615" : " LIMIT -1"
        }
        if (offset !== undefined) {
          sql += " OFFSET " + q.bind(offset)
        }
        if (materialize) {
          sql = cockroachPage(q, sql, selected, joins, order)
        }
        return readPage(q, sql, joins)
      }
      function insertStatement(q: Query, table: string, names: string[], data: Row[]) {
        if (db.sqliteBatch && names.length * data.length > 100) {
          const rows = data.map((row) => names.map((name) => row[name]))
          const fields = names.map((_, i) => "json_extract(value, '$[" + i + "]')")
          return `INSERT INTO ${q.table(table)} (${names.map(column).join(",")}) SELECT ${fields.join(",")} FROM json_each(${q.bind(JSON.stringify(rows))})`
        }
        const missing = provider === "sqlite" ? "NULL" : "DEFAULT"
        const values = data.map(
          (row) =>
            "(" +
            names.map((name) => (Object.hasOwn(row, name) ? valueOf(q, table, name, row[name]) : missing)).join(",") +
            ")"
        )
        const target = q.table(table)
        const output = mssql ? " OUTPUT " + projection(table, undefined, "inserted.") : ""
        const sql = `INSERT INTO ${target} (${names.map(column).join(",")})${output} VALUES ${values.join(",")}`
        return sql
      }
      async function insert(table: string, data: Row[]) {
        if (!data.length) {
          return []
        }
        const names = [...new Set(data.flatMap((row) => Object.keys(row)))]
        if (mssql && data.length >= 30) {
          // Probe before any writes. Retrying a failed insert as VALUES could duplicate a write.
          supportsOpenJson ??=
            Number(
              (await db.query("SELECT compatibility_level FROM sys.databases WHERE database_id = DB_ID()", []))[0]
                ?.compatibility_level
            ) >= 130
          const bulk = supportsOpenJson && sqlServerInserts(tables.get(table)!.fields, names, data, column)
          if (bulk) {
            const list = names.map(column).join(",")
            const insertAll = async (session: SqlConnection) => {
              const rows: Row[] = []
              for (const batch of bulk.batches) {
                const q = query()
                const sql = `INSERT INTO ${q.table(table)} (${list}) OUTPUT ${projection(table, undefined, "inserted.")} SELECT ${list} FROM OPENJSON(${q.bind(batch)}) WITH (${bulk.layout})`
                rows.push(...(await run(q, sql, session)))
              }
              return orderedRows(data, rows)
            }
            return bulk.batches.length === 1 ? insertAll(db) : db.transaction(insertAll)
          }
        }
        const size = mssql
          ? Math.min(1000, Math.floor(2000 / names.length))
          : Math.max(1, Math.floor(30000 / names.length))
        if (!db.sqliteBatch && data.length > size) {
          return db.transaction(async (tx) => {
            const result: Row[] = []
            const inside = driver(tx)
            for (let i = 0; i < data.length; i += size) {
              result.push(...(await inside.createMany({ table, data: data.slice(i, i + size) })))
            }
            return result
          })
        }
        const q = query()
        const target = q.table(table)
        const sql = insertStatement(q, table, names, data)
        if (mssql) {
          const rows = await run(q, sql)
          if (data.length === 1) {
            return rows
          }
          return orderedRows(data, rows)
        }
        if (provider !== "mysql") {
          return run(q, sql + " RETURNING " + projection(table))
        }
        // MySQL has no RETURNING. Fetch the whole batch once and restore input order.
        return db.transaction(async (tx) => {
          await execute(q, sql, tx)
          const read = query()
          const ids = data.map((row) => read.bind(row.id))
          const rows = await run(read, `SELECT ${projection(table)} FROM ${target} WHERE id IN (${ids.join(",")})`, tx)
          return orderedRows(data, rows)
        })
      }
      function assignments(q: Query, table: string, fields: Row, increment: Record<string, number>) {
        const set = Object.entries(fields).map(([name, value]) => column(name) + "=" + valueOf(q, table, name, value))
        for (const [name, value] of Object.entries(increment)) {
          const key = column(name)
          set.push(`${key}=COALESCE(${key},0)+${q.bind(value)}`)
        }
        if (!set.length) {
          throw new Error("An update needs at least one field.")
        }
        return set.join(",")
      }
      async function update(input: Parameters<AdapterDriver["update"]>[0], increment: Record<string, number> = {}) {
        const q = query(),
          { table, where, update: fields } = input
        const set = assignments(q, table, fields, increment)
        const target = q.table(table)
        if (mssql) {
          const rows = await run(
            q,
            `UPDATE TOP (1) t0 SET ${set} OUTPUT ${projection(table, undefined, "inserted.")} FROM ${target} t0 WHERE ${q.filter(where)}`
          )
          return rows[0] ?? null
        }
        // A required equality on the primary key already limits the write to one row.
        const key = where.find(
          (w) =>
            w.type === "field" &&
            w.column === "id" &&
            w.connector === "AND" &&
            w.mode === "sensitive" &&
            w.operator === "eq" &&
            typeof w.value === "string"
        )
        const knownId = key?.type === "field" ? key.value : undefined
        if (provider === "mysql") {
          // Lock the match before changing it. An increment or key change may invalidate the original predicate.
          return db.transaction(async (tx) => {
            let id = knownId
            let condition = q.filter(where)
            if (id === undefined) {
              const lock = query()
              const [row] = await run(
                lock,
                `SELECT id FROM ${target} t0 WHERE ${lock.filter(where)} LIMIT 1 FOR UPDATE`,
                tx
              )
              if (!row) {
                return null
              }
              id = row.id
              // A related row in the predicate can change while the target row is locked.
              condition += " AND t0.id=" + q.bind(id)
            }
            const matched = await execute(q, `UPDATE ${target} AS t0 SET ${set} WHERE ${condition}`, tx)
            if (!matched) {
              return null
            }
            const read = query()
            const [result] = await run(
              read,
              `SELECT ${projection(table)} FROM ${target} WHERE id=${read.bind(fields.id ?? id)}`,
              tx
            )
            if (!result) {
              throw new Error("Could not read back an updated row.")
            }
            return result
          })
        }
        const rows = await run(q, singleUpdate(q, table, set, where, knownId !== undefined))
        return rows[0] ?? null
      }
      function singleUpdate(q: Query, table: string, set: string, where: Select["where"], byId: boolean) {
        const target = q.table(table)
        const lock = provider === "pg" ? " FOR UPDATE" : ""
        const filter = byId
          ? q.filter(where)
          : `t0.id=(SELECT t0.id FROM ${target} t0 WHERE ${q.filter(where)} LIMIT 1${lock})`
        return `UPDATE ${target} AS t0 SET ${set} WHERE ${filter} RETURNING ${projection(table)}`
      }
      function many(q: Query, table: string, where: Select["where"], fields?: Row) {
        const target = q.table(table)
        const set = fields ? assignments(q, table, fields, {}) : undefined
        const action = set ? "UPDATE" : "DELETE FROM"
        const update = set ? " SET " + set : ""
        if (mssql) {
          return `${set ? "UPDATE" : "DELETE"} t0${update} FROM ${target} t0 WHERE ${q.filter(where)}`
        }
        return `${action} ${target} AS t0${update} WHERE ${q.filter(where)}` + (db.sqliteBatch ? " RETURNING 1" : "")
      }
      const transactions = transactionBatch<SqlConnection>((run) => db.transaction(run), driver)
      function compile(w: ColumnWrite) {
        const q = query(),
          { table } = w
        let sql: string
        if (w.type === "create" || w.type === "createMany") {
          const rows = w.type === "create" ? [w.data] : w.data
          const names = [...new Set(rows.flatMap((row) => Object.keys(row)))]
          sql = rows.length
            ? insertStatement(q, table, names, rows) + " RETURNING " + projection(table)
            : "DELETE FROM " + q.table(table) + " WHERE 1=0"
        } else if (w.type === "update" || w.type === "incrementOne") {
          const set =
            w.type === "incrementOne" ? assignments(q, table, w.set, w.increment) : assignments(q, table, w.update, {})
          sql = singleUpdate(q, table, set, w.where, false)
        } else {
          sql = many(q, table, w.where, w.type === "updateMany" ? w.update : undefined)
        }
        return { sql, parameters: q.parameters }
      }
      return {
        async create({ table, data }) {
          return (await insert(table, [data]))[0]!
        },
        createMany: ({ table, data }) => insert(table, data),
        async findOne(input) {
          return (await select({ ...input, sortBy: [], limit: 1 }))[0] ?? null
        },
        findMany: select,
        async count({ table, where }) {
          const q = query()
          return Number((await run(q, `SELECT count(*) AS n FROM ${q.table(table)} t0 WHERE ${q.filter(where)}`))[0]!.n)
        },
        async countGroups({ table, where, groupBy, min = [] }) {
          const q = query()
          const group = groupBy.map(column).join(",")
          const expressions = [
            ...groupBy.map((name, i) => column(name) + " AS g" + i),
            ...min.map((name, i) => "min(" + column(name) + ") AS m" + i),
            "count(*) AS n"
          ]
          const rows = await run(
            q,
            `SELECT ${expressions.join(",")} FROM ${q.table(table)} t0 WHERE ${q.filter(where)} GROUP BY ${group}`
          )
          return rows.map((row) => ({
            group: Object.fromEntries(groupBy.map((name, i) => [name, row["g" + i]])),
            count: Number(row.n),
            ...(min.length ? { min: Object.fromEntries(min.map((name, i) => [name, row["m" + i]])) } : {})
          }))
        },
        update: (input) => update(input),
        incrementOne: ({ table, where, set, increment }) => update({ table, where, update: set }, increment),
        async updateMany({ table, where, update: fields }) {
          const q = query()
          const sql = many(q, table, where, fields)
          return db.sqliteBatch ? (await run(q, sql)).length : execute(q, sql)
        },
        async consumeOne({ table, where }) {
          const q = query(),
            target = q.table(table)
          const filter = q.filter(where)
          if (provider === "mysql") {
            return db.transaction(async (tx) => {
              const [row] = await run(
                q,
                `SELECT ${projection(table)} FROM ${target} t0 WHERE ${filter} LIMIT 1 FOR UPDATE`,
                tx
              )
              if (!row) {
                return null
              }
              const del = query()
              const count = await execute(
                del,
                `DELETE FROM ${target} AS t0 WHERE t0.id=${del.bind(row.id)} AND ${del.filter(where)}`,
                tx
              )
              return count ? row : null
            })
          }
          if (mssql) {
            const [row] = await run(
              q,
              `DELETE TOP (1) t0 OUTPUT ${projection(table, undefined, "deleted.")} FROM ${target} t0 WHERE ${filter}`
            )
            return row ?? null
          }
          const lock = provider === "pg" ? " FOR UPDATE" : ""
          const [row] = await run(
            q,
            `DELETE FROM ${target} AS t0 WHERE t0.id=(SELECT t0.id FROM ${target} t0 WHERE ${filter} LIMIT 1${lock}) RETURNING ${projection(table)}`
          )
          return row ?? null
        },
        async deleteMany({ table, where }) {
          const q = query()
          const sql = many(q, table, where)
          return db.sqliteBatch ? (await run(q, sql)).length : execute(q, sql)
        },
        async batch(writes) {
          if (db.sqliteBatch) {
            const results = await db.sqliteBatch([], writes.map(compile), false)
            if (!results) {
              throw new Error("Unexpected conditional batch result.")
            }
            return results.map(({ results }, i) => {
              const type = writes[i]!.type
              return type === "createMany" || type === "updateMany" || type === "deleteMany"
                ? results.length
                : (results[0] ?? null)
            })
          }
          return transactions.batch(writes)
        },
        async batchWith({ queries, writes }) {
          if (db.sqliteBatch) {
            return (await db.sqliteBatch(queries, writes.map(compile), true)) !== false
          }
          return transactions.batchWith({ queries, writes })
        },
        withTransaction: (tx) => driver(nested(db.bind(tx), mssql))
      }
    }
    return createAdapterFactory(
      {
        id,
        options: { provider, ...options },
        verifySchema: (schema) =>
          verifySqlSchema(
            schema,
            options.provider ?? "pg",
            async (text) => connection.query(text, []),
            options.schemaName
          ),
        getLimits: () => (connection.sqliteBatch ? { queriesPerRequest: 1000 } : {}),
        generateId: options.generateId ?? (() => crypto.randomUUID()),
        supportsArrays: provider === "pg",
        supportsJSON: provider === "pg",
        toDriver(value) {
          if (provider !== "pg" && typeof value === "boolean") {
            return Number(value)
          }
          return value
        },
        fromDriver(value, { field }) {
          if (field.type === "date" && !(value instanceof Date)) {
            const text = String(value).replace(" ", "T")
            return new Date(/^\d{4}-\d\d-\d\dT[\d:.]+$/.test(text) ? text + "Z" : text)
          }
          if (field.type === "boolean") {
            return Boolean(value)
          }
          return field.type === "number" || typeof value === "bigint" ? Number(value) : value
        }
      },
      driver(connection)
    )({ schema })
  }
}
