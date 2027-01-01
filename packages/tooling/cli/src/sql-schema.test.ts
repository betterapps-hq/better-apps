import type { DatabaseAdapterFactory, DatabaseSchema } from "better-apps"
import { expect, it } from "vite-plus/test"
import { generateSchema, generateTables } from "./generate.js"

const tables: DatabaseSchema = {
  "notes.entry": {
    modelName: "noteEntry",
    fields: {
      body: { type: "string" },
      parentId: {
        type: "string",
        required: false,
        references: { model: "notes.entry", field: "id", onDelete: "set null" }
      },
      owner: {
        type: "string",
        fieldName: "authorCode",
        references: { model: "notes.author", field: "code", onDelete: "restrict" }
      },
      editorId: { type: "string", references: { model: "notes.author", field: "id" }, unique: true },
      tags: { type: "string[]", required: false },
      counts: { type: "number[]" },
      metadata: { type: "json" },
      seenAt: { type: "date", onUpdate: () => new Date() },
      score: { type: "number", bigint: true, defaultValue: 0 },
      status: { type: ["open", "closed"], index: true }
    },
    indexes: [{ fields: ["owner", "id"], unique: true }]
  },
  "notes.author": {
    modelName: "noteAuthor",
    fields: { code: { type: "string", fieldName: "publicCode", unique: true } }
  },
  ignored: { modelName: "external", fields: {}, disableMigrations: true }
}

function adapter(id: string, schemaName?: string, provider = "pg") {
  return (() => ({ id, options: { schemaName, provider } })) as unknown as DatabaseAdapterFactory
}

it("creates PostgreSQL tables and indexes before adding foreign keys", async () => {
  const database = adapter("kysely", 'app"data')
  const { code, fileName } = await generateTables({ database, tables })
  expect(fileName).toBe("./better-apps-schema.sql")
  expect(code).toContain('CREATE TABLE "app""data"."note_entry"')
  expect(code).toContain('"seen_at" timestamptz(3),')
  expect(code).toContain('"score" bigint NOT NULL,')
  expect(code).toContain('"tags" text[],')
  expect(code).toContain('"counts" integer[] NOT NULL')
  expect(code).toContain(
    'CREATE UNIQUE INDEX "note_entry_author_code_id_uidx" ON "app""data"."note_entry" ("author_code", "id")'
  )
  expect(code).toContain('CREATE INDEX "note_entry_status_idx"')
  expect(code).toContain(
    'FOREIGN KEY ("author_code") REFERENCES "app""data"."note_author" ("public_code") ON DELETE RESTRICT'
  )
  expect(code!.lastIndexOf("CREATE UNIQUE INDEX")).toBeLessThan(code!.indexOf("ALTER TABLE"))
  expect(code).not.toContain("external")
})

it("pairs self and multiple relations, maps renamed columns and keeps the application's Prisma settings separate", async () => {
  const { code, fileName, schemaProblems } = await generateTables({ database: adapter("prisma", "notes"), tables })
  expect(schemaProblems).toEqual([
    expect.stringContaining('ALTER TABLE "notes"."note_entry" ALTER COLUMN "counts" SET NOT NULL;')
  ])
  expect(fileName).toBe("./prisma/better-apps.prisma")
  expect(code).toContain('@@schema("notes")')
  expect(code).toContain('@@map("note_entry")')
  expect(code).toContain('owner String @map("author_code")')
  expect(code).toContain('@@unique([owner, id], map: "note_entry_author_code_id_uidx")')
  expect(code).toContain('parent NoteEntry? @relation("NoteEntry_parentId"')
  expect(code).toContain('noteEntryByParentId NoteEntry[] @relation("NoteEntry_parentId")')
  expect(code).toContain(
    'ownerRelation NoteAuthor @relation("NoteEntry_owner", fields: [owner], references: [code], onDelete: Restrict'
  )
  expect(code).toContain('noteEntryByEditorId NoteEntry? @relation("NoteEntry_editorId")')
  expect(code).toContain("tags String[]\n")
  expect(code).toContain("seenAt DateTime?")
  expect(code).not.toMatch(/datasource|generator|External|@default/)
})

it.each(["prisma", "kysely"])("includes the outbox and honors an explicit file for %s", async (id) => {
  const { fileName, code } = await generateSchema({ database: adapter(id), features: [], file: "custom" })
  expect(fileName).toBe("custom")
  expect(code).toContain("btap_event")
  expect(code).not.toMatch(/CREATE SCHEMA|@@schema/)
})

it("reports invalid references and identifiers before writing Prisma models", async () => {
  const database = adapter("prisma")
  const generate = (schema: DatabaseSchema) => generateTables({ database, tables: schema })
  await expect(generate({ "notes.entry": tables["notes.entry"]! })).rejects.toThrow("notes.author.code")
  await expect(
    generate({ ...tables, "notes.author": { ...tables["notes.author"]!, disableMigrations: true } })
  ).rejects.toThrow("generated model")
  await expect(generate({ a: { modelName: "bad-model", fields: {} } })).rejects.toThrow("Prisma identifier")
})

it.each(["mysql", "sqlite"])(
  "stores lists as JSON text and generates dialect-specific keys for %s",
  async (provider) => {
    const generate = (id: string) => generateTables({ database: adapter(id, undefined, provider), tables })
    const { code, schemaProblems } = await generate("prisma")
    expect(schemaProblems).toEqual([])
    expect(code).toContain("tags String?")
    expect(code).toContain("counts String")
  }
)

async function schemas(provider: string) {
  const generate = (id: string) => generateTables({ database: adapter(id, undefined, provider), tables })
  return { code: (await generate("prisma")).code, sql: (await generate("kysely")).code }
}

it("sizes MySQL strings for indexes and preserves millisecond precision", async () => {
  const { code, sql } = await schemas("mysql")
  expect(code).toContain("id String @id @db.VarChar(150)")
  expect(code).toContain('owner String @map("author_code") @db.VarChar(255)')
  expect(code).toContain("body String @db.LongText")
  expect(sql).toContain("varchar(150) PRIMARY KEY")
  expect(sql).toContain("datetime(3)")
})
it("declares SQLite references inline", async () => {
  const { code, sql } = await schemas("sqlite")
  expect(code).not.toContain("@db.")
  expect(sql).not.toContain("ALTER TABLE")
  expect(sql).toContain('"parent_id" text REFERENCES "note_entry" ("id") ON DELETE SET NULL')
})

it("uses SQL Server storage for indexed Unicode strings, JSON, lists and dates", async () => {
  const sql = await generateTables({ database: adapter("kysely", undefined, "mssql"), tables })
  expect(sql.code).toContain('"metadata" nvarchar(max)')
  expect(sql.code).toContain('"seen_at" datetime2(3)')
  expect(sql.code).toContain("ON DELETE NO ACTION")
  const prisma = await generateTables({ database: adapter("prisma", undefined, "mssql"), tables })
  expect(prisma.code).toContain("metadata String @db.NVarChar(Max)")
  expect(prisma.code).toContain("tags String? @db.NVarChar(Max)")
  expect(prisma.code).toContain("id String @id @db.NVarChar(150)")
})
it("maps MongoDB string ids and uses native CockroachDB arrays", async () => {
  const mongo = await generateTables({ database: adapter("prisma", undefined, "mongodb"), tables })
  expect(mongo.code).toContain('id String @id @map("_id")')
  const sql = await generateTables({ database: adapter("kysely", undefined, "cockroachdb"), tables })
  expect(sql.code).toContain('"counts" int4[] NOT NULL')
})

const paths: DatabaseSchema = {
  item: {
    modelName: "item",
    fields: {
      parentId: { type: "string", references: { model: "parent", field: "id" } },
      stepId: { type: "string", references: { model: "step", field: "id" } },
      token: { type: "string", required: false, unique: true }
    }
  },
  step: { modelName: "step", fields: { parentId: { type: "string", references: { model: "parent", field: "id" } } } },
  parent: { modelName: "parent", fields: {} }
}

it("keeps a single cascade route and filters nullable unique keys in SQL Server", async () => {
  const generate = (id: string, provider = "mssql") =>
    generateTables({ database: adapter(id, undefined, provider), tables: paths })
  const sql = await generate("kysely")
  expect(sql.code).toContain(
    'ALTER TABLE "item" ADD FOREIGN KEY ("parent_id") REFERENCES "parent" ("id") ON DELETE NO ACTION'
  )
  expect(sql.code).toContain('FOREIGN KEY ("step_id") REFERENCES "step" ("id") ON DELETE CASCADE')
  expect(sql.code).toContain('ON "item" ("token") WHERE "token" IS NOT NULL')
  expect(sql.schemaProblems).toEqual([expect.stringContaining("item.parentId")])
  const prisma = await generate("prisma")
  expect(prisma.code).toContain("fields: [parentId], references: [id], onDelete: NoAction")
  expect(prisma.code).toContain("where: raw(")
  expect(prisma.schemaProblems).toContainEqual(expect.stringContaining("partialIndexes"))
  const pg = await generate("kysely", "pg")
  expect(pg.code).not.toMatch(/NO ACTION|WHERE/)
})

it("breaks self references on SQL Server and reports MongoDB partial index commands", async () => {
  const sql = await generateTables({ database: adapter("prisma", undefined, "mssql"), tables })
  expect(sql.code).toContain("fields: [parentId], references: [id], onDelete: NoAction")
  const mongo = await generateTables({ database: adapter("prisma", undefined, "mongodb"), tables: paths })
  expect(mongo.schemaProblems).toEqual([
    expect.stringContaining('"partialFilterExpression":{"token":{"$type":"string"}}')
  ])
})
