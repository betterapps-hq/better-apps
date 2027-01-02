// Test databases, reached through Drizzle's own drivers so the adapter runs the queries it builds for each kind of
// database. SQLite runs in memory on node:sqlite and D1 in a local Miniflare runtime, so both run everywhere.
// PostgreSQL, Neon and MySQL need the servers in test/compose.yaml: `pnpm test:servers` starts them and runs the tests
// against them, and `pnpm test` collects the local cases.
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { testTables as commentTables } from "@better-apps/adapter-test"
import { neon, neonConfig, Pool as NeonPool } from "@neondatabase/serverless"
import { defineFeature, type DatabaseSchema, type FeatureSchema } from "better-apps"
import { sql } from "drizzle-orm"
import { drizzle as drizzleD1 } from "drizzle-orm/d1"
import { drizzle as drizzleDurableObject } from "drizzle-orm/durable-sqlite"
import { bigint, boolean, datetime, int, json, mysqlTable, text as mysqlText, varchar } from "drizzle-orm/mysql-core"
import { drizzle as drizzleMysqlProxy } from "drizzle-orm/mysql-proxy"
import { drizzle as drizzleMysql } from "drizzle-orm/mysql2"
import { drizzle as drizzleNeonHttp } from "drizzle-orm/neon-http"
import { drizzle as drizzleNeonServerless } from "drizzle-orm/neon-serverless"
import { drizzle as drizzlePostgres } from "drizzle-orm/node-postgres"
import * as pgCore from "drizzle-orm/pg-core"
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { drizzle as drizzleSqliteProxy } from "drizzle-orm/sqlite-proxy"
import { Miniflare } from "miniflare"
import { createConnection, createPool } from "mysql2/promise"
import pg from "pg"
import type { DrizzleAdapterConfig, DrizzleDatabase } from "../src/index"

/** Tables as an adapter is told of them, each with the same name as its model, whatever features call theirs. */
export const tablesOf = (schema: FeatureSchema): DatabaseSchema =>
  Object.fromEntries(Object.entries(schema).map(([model, table]) => [model, { ...table, modelName: model }]))

export const schema = tablesOf(commentTables)
/** A feature with these tables, which Drizzle's schema needs under the names that core gives them. */
export const comments = defineFeature({ id: "comments", schema: commentTables })

// The tables follow what `better-apps generate` writes for each dialect.
const comment = sqliteTable("comment", {
  id: text("id").primaryKey(),
  subjectId: text("subject_id").notNull(),
  body: text("body").notNull(),
  author: text("author"),
  score: integer("score").default(0).notNull(),
  views: integer("views"),
  pinned: integer("pinned", { mode: "boolean" }).default(false).notNull(),
  tags: text("tags", { mode: "json" }),
  metadata: text("metadata", { mode: "json" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).$onUpdate(() => new Date())
})
const reaction = sqliteTable("reaction", {
  id: text("id").primaryKey(),
  commentId: text("comment_id")
    .notNull()
    .references(() => comment.id, { onDelete: "cascade" }),
  emoji: text("emoji").notNull(),
  place: integer("place")
})
const btapEvent = sqliteTable("btap_event", {
  id: text("id").primaryKey(),
  feature: text("feature").notNull(),
  type: text("type").notNull(),
  data: text("data", { mode: "json" }),
  actor: text("actor", { mode: "json" }),
  author: text("author", { mode: "json" }),
  silent: integer("silent", { mode: "boolean" }).default(false).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  availableAt: integer("available_at", { mode: "timestamp_ms" }).notNull(),
  attempts: integer("attempts").default(0).notNull(),
  retryFor: text("retry_for", { mode: "json" }),
  lastError: text("last_error")
})
export const sqliteSchema = { comment, reaction, btapEvent }

const pgComment = pgCore.pgTable("comment", {
  id: pgCore.text("id").primaryKey(),
  subjectId: pgCore.text("subject_id").notNull(),
  body: pgCore.text("body").notNull(),
  author: pgCore.text("author"),
  score: pgCore.integer("score").default(0).notNull(),
  views: pgCore.bigint("views", { mode: "number" }),
  pinned: pgCore.boolean("pinned").default(false).notNull(),
  tags: pgCore.text("tags").array(),
  metadata: pgCore.jsonb("metadata"),
  createdAt: pgCore.timestamp("created_at").defaultNow().notNull(),
  updatedAt: pgCore.timestamp("updated_at").$onUpdate(() => new Date())
})
const pgReaction = pgCore.pgTable("reaction", {
  id: pgCore.text("id").primaryKey(),
  commentId: pgCore
    .text("comment_id")
    .notNull()
    .references(() => pgComment.id, { onDelete: "cascade" }),
  emoji: pgCore.text("emoji").notNull(),
  place: pgCore.integer("place")
})
const pgEvent = pgCore.pgTable("btap_event", {
  id: pgCore.text("id").primaryKey(),
  feature: pgCore.text("feature").notNull(),
  type: pgCore.text("type").notNull(),
  data: pgCore.jsonb("data"),
  actor: pgCore.jsonb("actor"),
  author: pgCore.jsonb("author"),
  silent: pgCore.boolean("silent").default(false).notNull(),
  createdAt: pgCore.timestamp("created_at").notNull(),
  availableAt: pgCore.timestamp("available_at").notNull(),
  attempts: pgCore.integer("attempts").default(0).notNull(),
  retryFor: pgCore.jsonb("retry_for"),
  lastError: pgCore.text("last_error")
})
const pgSchema = { comment: pgComment, reaction: pgReaction, btapEvent: pgEvent }

function defineMysqlSchema(jsonType: "json" | "text") {
  const jsonColumn = (name: string) => (jsonType === "json" ? json(name) : mysqlText(name))
  const comment = mysqlTable("comment", {
    id: varchar("id", { length: 36 }).primaryKey(),
    subjectId: mysqlText("subject_id").notNull(),
    body: mysqlText("body").notNull(),
    author: mysqlText("author"),
    score: int("score").default(0).notNull(),
    views: bigint("views", { mode: "number" }),
    pinned: boolean("pinned").default(false).notNull(),
    tags: mysqlText("tags"),
    metadata: jsonColumn("metadata"),
    createdAt: datetime("created_at", { fsp: 3 })
      .default(sql`(utc_timestamp(3))`)
      .notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).$onUpdate(() => new Date())
  })
  const reaction = mysqlTable("reaction", {
    id: varchar("id", { length: 36 }).primaryKey(),
    commentId: varchar("comment_id", { length: 36 })
      .notNull()
      .references(() => comment.id, { onDelete: "cascade" }),
    emoji: mysqlText("emoji").notNull(),
    place: int("place")
  })
  const btapEvent = mysqlTable("btap_event", {
    id: varchar("id", { length: 36 }).primaryKey(),
    feature: mysqlText("feature").notNull(),
    type: mysqlText("type").notNull(),
    data: jsonColumn("data"),
    actor: jsonColumn("actor"),
    author: jsonColumn("author"),
    silent: boolean("silent").default(false).notNull(),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    availableAt: datetime("available_at", { fsp: 3 }).notNull(),
    attempts: int("attempts").default(0).notNull(),
    retryFor: jsonColumn("retry_for"),
    lastError: mysqlText("last_error")
  })
  return { comment, reaction, btapEvent }
}
const mysqlSchema = defineMysqlSchema("json")
// MySQL drivers such as mysql2 parse a json column, and the SQLite stand-in can't, so it stores JSON as text.
const mysqlStandInSchema = defineMysqlSchema("text")

const sqliteTables = [
  `CREATE TABLE comment (
    id TEXT PRIMARY KEY, subject_id TEXT NOT NULL, body TEXT NOT NULL, author TEXT, score INTEGER DEFAULT 0 NOT NULL,
    views INTEGER, pinned INTEGER DEFAULT false NOT NULL, tags TEXT, metadata TEXT, created_at INTEGER NOT NULL,
    updated_at INTEGER
  )`,
  `CREATE TABLE reaction (
    id TEXT PRIMARY KEY, comment_id TEXT NOT NULL REFERENCES comment(id) ON DELETE CASCADE, emoji TEXT NOT NULL,
    place INTEGER
  )`,
  `CREATE UNIQUE INDEX reaction_place ON reaction (comment_id, place)`,
  `CREATE TABLE btap_event (
    id TEXT PRIMARY KEY, feature TEXT NOT NULL, type TEXT NOT NULL, data TEXT, actor TEXT, author TEXT,
    silent INTEGER DEFAULT false NOT NULL, created_at INTEGER NOT NULL, available_at INTEGER NOT NULL,
    attempts INTEGER DEFAULT 0 NOT NULL, retry_for TEXT, last_error TEXT
  )`
]

const postgresTables = `
  DROP TABLE IF EXISTS reaction, comment, btap_event;
  CREATE TABLE comment (
    id text PRIMARY KEY, subject_id text NOT NULL, body text NOT NULL, author text, score integer DEFAULT 0 NOT NULL,
    views bigint, pinned boolean DEFAULT false NOT NULL, tags text[], metadata jsonb,
    created_at timestamp DEFAULT now() NOT NULL, updated_at timestamp
  );
  CREATE TABLE reaction (
    id text PRIMARY KEY, comment_id text NOT NULL REFERENCES comment(id) ON DELETE CASCADE, emoji text NOT NULL,
    place integer
  );
  CREATE UNIQUE INDEX reaction_place ON reaction (comment_id, place);
  CREATE TABLE btap_event (
    id text PRIMARY KEY, feature text NOT NULL, type text NOT NULL, data jsonb, actor jsonb, author jsonb,
    silent boolean DEFAULT false NOT NULL, created_at timestamp NOT NULL, available_at timestamp NOT NULL,
    attempts integer DEFAULT 0 NOT NULL, retry_for jsonb, last_error text
  );
`

const mysqlTables = `
  DROP TABLE IF EXISTS reaction, comment, btap_event;
  CREATE TABLE comment (
    id varchar(36) PRIMARY KEY, subject_id text NOT NULL, body text NOT NULL, author text, score int DEFAULT 0 NOT NULL,
    views bigint, pinned boolean DEFAULT false NOT NULL, tags text, metadata json,
    created_at datetime(3) DEFAULT (utc_timestamp(3)) NOT NULL, updated_at datetime(3)
  );
  CREATE TABLE reaction (
    id varchar(36) PRIMARY KEY, comment_id varchar(36) NOT NULL, emoji text NOT NULL, place int,
    UNIQUE KEY reaction_place (comment_id, place), FOREIGN KEY (comment_id) REFERENCES comment(id) ON DELETE CASCADE
  );
  CREATE TABLE btap_event (
    id varchar(36) PRIMARY KEY, feature text NOT NULL, type text NOT NULL, data json, actor json, author json,
    silent boolean DEFAULT false NOT NULL, created_at datetime(3) NOT NULL, available_at datetime(3) NOT NULL,
    attempts int DEFAULT 0 NOT NULL, retry_for json, last_error text
  );
`

type Method = "run" | "all" | "values" | "get" | "execute"

/**
 * What Cloudflare D1 takes in a statement, so one that's too much for it fails in these tests too.
 * @see https://developers.cloudflare.com/d1/platform/limits/
 */
const d1Limits = {
  sqlLength: 100_000,
  variableNumber: 100,
  exprDepth: 100,
  compoundSelect: 5,
  column: 100,
  functionArg: 32,
  likePatternLength: 50
}

export function open(limits: Partial<typeof d1Limits> = d1Limits, statements: readonly string[] = sqliteTables) {
  const sqlite = new DatabaseSync(":memory:", { limits })
  sqlite.exec(["PRAGMA foreign_keys = ON", ...statements].join(";\n"))
  const query = (sql: string, params: unknown[], method: Method) => {
    const statement = sqlite.prepare(sql)
    const values = params as SQLInputValue[]
    if (method === "run" || method === "execute") {
      const { changes, lastInsertRowid } = statement.run(...values)
      return { rows: [{ affectedRows: Number(changes), insertId: Number(lastInsertRowid) }] }
    }
    statement.setReturnArrays(true)
    // setReturnArrays makes rows arrays of values, which node:sqlite's types don't follow.
    const rows: unknown = method === "get" ? statement.get(...values) : statement.all(...values)
    return { rows: rows as unknown[] }
  }
  const atomic = async <T>(run: () => T | Promise<T>): Promise<T> => {
    sqlite.exec("BEGIN")
    try {
      const result = await run()
      sqlite.exec("COMMIT")
      return result
    } catch (error) {
      sqlite.exec("ROLLBACK")
      throw error
    }
  }
  // What a Durable Object has to reach its database.
  const storage = {
    sql: {
      exec(sql: string, ...values: SQLInputValue[]) {
        const statement = sqlite.prepare(sql)
        const names = statement.columns().map(({ name }) => name)
        statement.setReturnArrays(true)
        const rows = statement.all(...values) as unknown as unknown[][]
        const objects = rows.map((row) => Object.fromEntries(row.map((value, index) => [names[index], value])))
        return { toArray: () => objects, next: () => objects.values().next(), raw: () => ({ toArray: () => rows }) }
      }
    },
    transactionSync<T>(run: () => T): T {
      sqlite.exec("BEGIN")
      try {
        const result = run()
        sqlite.exec("COMMIT")
        return result
      } catch (error) {
        sqlite.exec("ROLLBACK")
        throw error
      }
    }
  } as unknown as Parameters<typeof drizzleDurableObject>[0]
  return { sqlite, query, atomic, storage }
}

// One local D1 runtime serves every D1 test; each test starts from empty tables.
let miniflare: Miniflare | undefined

export async function openD1(statements: readonly string[] = sqliteTables) {
  miniflare ??= new Miniflare({
    workers: [
      {
        config: {
          name: "databases",
          compatibilityDate: "2026-12-01",
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: "export default {}" } } },
          env: { DB: { type: "d1", id: "databases" } }
        }
      }
    ]
  })
  const d1 = await miniflare.getD1Database("DB")
  const drop = ["reaction", "comment", "btap_event"].map((table) => `DROP TABLE IF EXISTS ${table}`)
  await d1.batch([...drop, ...statements].map((sql) => d1.prepare(sql)))
  return d1
}

export async function closeD1() {
  await miniflare?.dispose()
  miniflare = undefined
}

const servers = process.env.BETTER_APPS_TEST_SERVERS === "1"
const postgresUrl = "postgres://postgres:postgres@localhost:15432/better_apps"
const mysqlUrl = "mysql://root:mysql@localhost:13306/better_apps"
// Neon's proxy takes the endpoint from the host name, so the driver connects to db.localtest.me. Requests go to the
// local proxy, so the name is never looked up.
export const neonUrl = "postgres://postgres:postgres@db.localtest.me:5432/better_apps"
neonConfig.fetchEndpoint = () => "http://localhost:14444/sql"
neonConfig.wsProxy = () => "localhost:14444/v1"
neonConfig.useSecureWebSocket = false

async function resetPostgres() {
  const client = new pg.Client(postgresUrl)
  await client.connect()
  try {
    await client.query(postgresTables)
  } finally {
    await client.end()
  }
}

export interface TestDatabase {
  db: DrizzleDatabase
  schema: Record<string, unknown>
  /** Adapter settings the database needs. */
  config?: Partial<DrizzleAdapterConfig>
  /** Closes the connection, for a driver that holds one. */
  close?(): Promise<void>
}

export interface DatabaseTarget {
  name: string
  provider: "pg" | "mysql" | "sqlite"
  /** Whether it has one connection, which can't have two transactions open at once. */
  isSingleConnection?: boolean
  /** Whether its transactions can't stay open between queries, if it has any. */
  hasNoTransactions?: boolean
  /** Connects to the database with empty tables. */
  connect(): Promise<TestDatabase>
  /** Stops anything the tests share, such as the local D1 runtime. */
  dispose?(): Promise<void>
}

const localDatabases: DatabaseTarget[] = [
  {
    name: "SQLite with batch()",
    provider: "sqlite",
    isSingleConnection: true,
    async connect() {
      const { sqlite, query, atomic } = open()
      const db = drizzleSqliteProxy(
        async (sql, params, method) => query(sql, params, method),
        (queries) => atomic(() => queries.map(({ sql, params, method }) => query(sql, params, method))),
        { schema: sqliteSchema }
      )
      return {
        db,
        schema: sqliteSchema,
        close: async () => sqlite.close()
      }
    }
  },
  {
    // better-sqlite3, Bun's SQLite driver and expo-sqlite answer at once too, and Drizzle runs all of them the same way.
    name: "SQLite that answers at once",
    provider: "sqlite",
    isSingleConnection: true,
    hasNoTransactions: true,
    async connect() {
      const { sqlite, storage } = open()
      return {
        db: drizzleDurableObject(storage, { schema: sqliteSchema }),
        schema: sqliteSchema,
        close: async () => sqlite.close()
      }
    }
  },
  {
    // sqlite-proxy without a batch callback still has batch(), which fails, so writes take the transaction path.
    name: "SQLite with transactions",
    provider: "sqlite",
    isSingleConnection: true,
    async connect() {
      const { sqlite, query } = open()
      const db = drizzleSqliteProxy(async (sql, params, method) => query(sql, params, method), { schema: sqliteSchema })
      return {
        db,
        schema: sqliteSchema,
        config: { batch: false },
        close: async () => sqlite.close()
      }
    }
  },
  {
    name: "Cloudflare D1",
    provider: "sqlite",
    hasNoTransactions: true,
    async connect() {
      const db = drizzleD1(await openD1(), { schema: sqliteSchema })
      return { db, schema: sqliteSchema }
    },
    dispose: closeD1
  },
  {
    // MySQL-dialect queries run on SQLite after small rewrites: SQLite has no DEFAULT in VALUES, no FOR UPDATE, no JSON
    // type and no boolean parameters. It covers the adapter's MySQL query flow where no MySQL server is running.
    name: "MySQL dialect on SQLite",
    provider: "mysql",
    isSingleConnection: true,
    async connect() {
      const { sqlite, query, atomic } = open({})
      // SQLite ignores COLLATE BINARY for LIKE. Match MySQL's binary pattern comparisons on this connection.
      sqlite.exec("PRAGMA case_sensitive_like = ON")
      const db = drizzleMysqlProxy(
        async (sql, params, method) =>
          query(
            sql
              .replaceAll(/\bdefault\b/g, "null")
              .replaceAll("COLLATE utf8mb4_bin", "COLLATE BINARY")
              .replaceAll("JSON_ARRAYAGG(", "json_group_array(")
              .replace(/ for update$/, "")
              .replace(/^insert ignore /, "insert or ignore ")
              // SQLite has no JSON type to cast to. Its -> returns JSON text, which compares the same way.
              .replaceAll(/JSON_EXTRACT\(([^,]+), \?\) = CAST\(\? AS JSON\)/g, "$1 -> ? = ?"),
            params.map((value) => (typeof value === "boolean" ? Number(value) : value)),
            method
          ),
        { schema: mysqlStandInSchema }
      )
      // Drizzle's MySQL proxy driver has no transactions, so the test supplies them.
      const tx: unknown = Object.create(db, { rollback: { value: () => undefined } })
      // A single SQLite connection must finish a transaction before starting the next.
      let ready = Promise.resolve()
      Object.defineProperty(db, "transaction", {
        value: (run: (tx: unknown) => unknown) => {
          const result = ready.then(() => atomic(() => run(tx)))
          ready = result.then(
            () => undefined,
            () => undefined
          )
          return result
        }
      })
      return {
        db,
        schema: mysqlStandInSchema,
        close: async () => sqlite.close()
      }
    }
  }
]

const serverDatabases: DatabaseTarget[] = [
  {
    // node-postgres, the driver Cloudflare's Hyperdrive documents, with transactions.
    name: "PostgreSQL",
    provider: "pg",
    async connect() {
      await resetPostgres()
      const pool = new pg.Pool({ connectionString: postgresUrl })
      const db = drizzlePostgres({ client: pool, schema: pgSchema })
      return { db, schema: pgSchema, close: () => pool.end() }
    }
  },
  {
    // Neon's serverless driver over HTTP, as on Workers without Hyperdrive. It has batch() but no transactions.
    name: "Neon over HTTP",
    provider: "pg",
    hasNoTransactions: true,
    async connect() {
      await resetPostgres()
      const db = drizzleNeonHttp({ client: neon(neonUrl), schema: pgSchema })
      return { db, schema: pgSchema }
    }
  },
  {
    name: "Neon over WebSockets",
    provider: "pg",
    async connect() {
      await resetPostgres()
      const pool = new NeonPool({ connectionString: neonUrl })
      const db = drizzleNeonServerless({ client: pool, schema: pgSchema })
      return { db, schema: pgSchema, close: () => pool.end() }
    }
  },
  {
    name: "MySQL",
    provider: "mysql",
    async connect() {
      const setup = await createConnection({ uri: mysqlUrl, multipleStatements: true })
      try {
        await setup.query(mysqlTables)
      } finally {
        await setup.end()
      }
      const pool = createPool(mysqlUrl)
      const db = drizzleMysql({ client: pool, schema: mysqlSchema, mode: "default" })
      return { db, schema: mysqlSchema, close: () => pool.end() }
    }
  }
]

export const databases = servers ? [...localDatabases, ...serverDatabases] : localDatabases
