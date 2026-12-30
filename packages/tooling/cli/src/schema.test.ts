// Checks the schema `better-apps generate` writes, past the generator's own output: it type-checks for every dialect,
// drizzle-kit turns it into SQL, and on SQLite the tables drizzle-kit creates take the adapter's reads and writes.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { pathToFileURL } from "node:url"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import { createDatabaseAdapter, defineFeature } from "better-apps"
import {
  generateDrizzleJson,
  generateMigration,
  generateMySQLDrizzleJson,
  generateMySQLMigration,
  generateSQLiteDrizzleJson,
  generateSQLiteMigration
} from "drizzle-kit/api"
import { drizzle as drizzleMysql } from "drizzle-orm/mysql-proxy"
import { drizzle as drizzlePg } from "drizzle-orm/pg-proxy"
import { drizzle as drizzleSqlite } from "drizzle-orm/sqlite-proxy"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { generateSchema } from "./index.js"

const projects = defineFeature({
  id: "projects",
  schema: {
    project: {
      fields: {
        name: { type: "string", required: true, unique: true },
        ownerId: { type: "string", required: true, index: true },
        status: { type: ["active", "archived"], required: true, defaultValue: "active" },
        budget: { type: "number", required: false, bigint: true },
        priority: { type: "number", required: true, defaultValue: 0 },
        public: { type: "boolean", required: true, defaultValue: false },
        tags: { type: "string[]", required: false },
        scores: { type: "number[]", required: false },
        settings: { type: "json", required: false },
        createdAt: { type: "date", required: true, defaultValue: () => new Date() },
        updatedAt: { type: "date", required: false, onUpdate: () => new Date() }
      },
      indexes: [{ fields: ["ownerId", "status"] }]
    },
    task: {
      fields: {
        projectId: { type: "string", required: true, references: { model: "project", field: "id" } },
        title: { type: "string", required: true, sortable: true },
        place: { type: "number", required: false },
        /** The task this one is a part of. */
        partOf: { type: "string", required: false, references: { model: "task", field: "id", onDelete: "set null" } }
      },
      indexes: [{ fields: ["projectId", "place"], unique: true }]
    },
    // Has no index, and a column with a long name.
    taskCompletionRequirement: {
      fields: {
        taskWithTheRequirement: { type: "string", references: { model: "task", field: "id" } },
        projectOfTheRequirement: { type: "string", fieldName: "of", references: { model: "project", field: "id" } }
      }
    }
  }
})
const features = [projects]

// Drizzle resolves from the generated files, so they're written inside the package, in a folder git ignores.
const root = join(import.meta.dirname, "../.generated")
let output: string

const generate = async (provider: "sqlite" | "pg" | "mysql", camelCase = false) => {
  const drivers = {
    sqlite: () => drizzleSqlite(async () => ({ rows: [] })),
    pg: () => drizzlePg(async () => ({ rows: [] })),
    mysql: () => drizzleMysql(async () => ({ rows: [] }))
  }
  const { code = "" } = await generateSchema({
    database: drizzleAdapter(drivers[provider](), { provider, camelCase }),
    features
  })
  const file = join(output, `${provider}${camelCase ? "-camel-case" : ""}.ts`)
  writeFileSync(file, code)
  return file
}

beforeAll(() => {
  mkdirSync(root, { recursive: true })
  output = mkdtempSync(join(root, "schema-"))
})
afterAll(() => rmSync(output, { recursive: true, force: true }))

describe("the generated schema", () => {
  it("type-checks for every dialect", { timeout: 60_000 }, async () => {
    const files = await Promise.all((["sqlite", "pg", "mysql"] as const).map(async (provider) => generate(provider)))
    const compilerOptions = {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "bundler",
      types: []
    }
    writeFileSync(join(output, "tsconfig.json"), JSON.stringify({ compilerOptions, files }))
    // TypeScript 7 has no compiler API in JavaScript, so this runs tsc itself.
    const tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin/tsc")
    const result = spawnSync(process.execPath, [tsc, "-p", join(output, "tsconfig.json")], { encoding: "utf8" })
    expect({ status: result.status, output: result.stdout + result.stderr }).toEqual({ status: 0, output: "" })
  })

  it("gives drizzle-kit what it needs to create PostgreSQL and MySQL tables", async () => {
    const pg = (await import(pathToFileURL(await generate("pg")).href)) as Record<string, unknown>
    const pgStatements = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(pg))
    expect(pgStatements.join("\n")).toMatch(
      /CREATE TABLE "btap_projects_project"[\s\S]*CREATE TABLE "btap_projects_task"/
    )
    expect(pgStatements.join("\n")).toContain('CREATE UNIQUE INDEX "btapProjectsTask_projectId_place_uidx"')

    const mysql = (await import(pathToFileURL(await generate("mysql")).href)) as Record<string, unknown>
    const mysqlStatements = await generateMySQLMigration(
      await generateMySQLDrizzleJson({}),
      await generateMySQLDrizzleJson(mysql)
    )
    expect(mysqlStatements.join("\n")).toMatch(
      /CREATE TABLE `btap_projects_project`[\s\S]*CREATE TABLE `btap_projects_task`/
    )
    expect(mysqlStatements.join("\n")).toMatch(/`tags` text,[\s\S]*`settings` json/)
    // A timestamp can't hold a date after January 19, 2038.
    expect(mysqlStatements.join("\n")).toContain("`created_at` datetime(3) NOT NULL DEFAULT (utc_timestamp(3))")
    expect(mysqlStatements.join("\n")).toContain("`updated_at` datetime(3)")
    expect(mysqlStatements.join("\n")).not.toMatch(/timestamp\(3\)[ ,]/)
  })

  it("names foreign keys after their table and column, short enough for MySQL", async () => {
    const referencesOf = async (provider: "pg" | "mysql", camelCase?: boolean) => {
      const schema = (await import(pathToFileURL(await generate(provider, camelCase)).href)) as Record<string, unknown>
      const statements =
        provider === "pg"
          ? await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema))
          : await generateMySQLMigration(await generateMySQLDrizzleJson({}), await generateMySQLDrizzleJson(schema))
      return statements.flatMap((sql) => {
        const [, name, onDelete] =
          /ADD CONSTRAINT [`"](\w+)[`"] FOREIGN KEY .* ON DELETE (cascade|set null)/.exec(sql) ?? []
        return name ? [[name, onDelete]] : []
      })
    }
    const names = [
      ["btap_projects_task_project_id_fk", "cascade"],
      ["btap_projects_task_part_of_fk", "set null"],
      [expect.stringMatching(/^btap_projects_task_completion_requirement_task_wit\w*_[0-9a-f]{8}_fk$/), "cascade"],
      ["btap_projects_task_completion_requirement_of_fk", "cascade"]
    ]
    expect(await referencesOf("pg")).toEqual(names)
    expect(await referencesOf("mysql")).toEqual(names)
    expect((await referencesOf("mysql")).filter(([name]) => name!.length > 64)).toEqual([])
    expect((await referencesOf("pg", true)).slice(0, 2)).toEqual([
      ["btapProjectsTask_projectId_fk", "cascade"],
      ["btapProjectsTask_partOf_fk", "set null"]
    ])
  })

  it("creates SQLite tables, through drizzle-kit, that the adapter reads and writes", async () => {
    const schema = (await import(pathToFileURL(await generate("sqlite")).href)) as Record<string, unknown>
    const statements = await generateSQLiteMigration(
      await generateSQLiteDrizzleJson({}),
      await generateSQLiteDrizzleJson(schema)
    )
    const sqlite = new DatabaseSync(":memory:")
    sqlite.exec("PRAGMA foreign_keys = ON")
    for (const statement of statements) {
      sqlite.exec(statement)
    }

    const db = drizzleSqlite(
      async (sql, params, method) => {
        const statement = sqlite.prepare(sql)
        const values = params as SQLInputValue[]
        if (method === "run") {
          statement.run(...values)
          return { rows: [] }
        }
        statement.setReturnArrays(true)
        // setReturnArrays makes rows arrays of values, which node:sqlite's types don't follow.
        const rows: unknown = method === "get" ? statement.get(...values) : statement.all(...values)
        return { rows: rows as unknown[] }
      },
      { schema }
    )
    const adapter = createDatabaseAdapter({
      database: drizzleAdapter(db, { provider: "sqlite", batch: false }),
      features
    })
    const project = await adapter.create({
      model: "projects.project",
      data: { name: "Atlas", ownerId: "ada", tags: ["a", "b"], scores: [1, 2], settings: { theme: "dark" } }
    })
    expect(project).toMatchObject({
      name: "Atlas",
      status: "active",
      budget: null,
      priority: 0,
      public: false,
      tags: ["a", "b"],
      scores: [1, 2],
      settings: { theme: "dark" },
      updatedAt: null
    })
    expect(project.createdAt).toBeInstanceOf(Date)
    await adapter.create({ model: "projects.task", data: { projectId: project.id, title: "Plan", place: 1 } })
    await adapter.create({ model: "projects.task", data: { projectId: project.id, title: "Someday" } })
    await adapter.create({ model: "projects.task", data: { projectId: project.id, title: "Maybe" } })

    // Drizzle wraps the database's error and names the query, so the constraint is in the cause.
    const failure = async (write: Promise<unknown>) =>
      write.then(
        () => "no error",
        (error: Error) => (error.cause instanceof Error ? error.cause.message : error.message)
      )
    expect(
      await failure(adapter.create({ model: "projects.project", data: { name: "Atlas", ownerId: "grace" } }))
    ).toBe("UNIQUE constraint failed: btap_projects_project.name")
    // Any number of tasks can have no place, and no two can have the same one.
    expect(
      await failure(
        adapter.create({ model: "projects.task", data: { projectId: project.id, title: "Build", place: 1 } })
      )
    ).toBe("UNIQUE constraint failed: btap_projects_task.project_id, btap_projects_task.place")
    expect(
      await failure(adapter.create({ model: "projects.task", data: { projectId: "missing", title: "Lost" } }))
    ).toBe("FOREIGN KEY constraint failed")
    await adapter.deleteMany({ model: "projects.project", where: [{ field: "id", value: project.id as string }] })
    expect(await adapter.count({ model: "projects.task" })).toBe(0)

    const indexes = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
    expect(indexes.map(({ name }) => name)).toEqual([
      "btapEvent_availableAt_idx",
      "btapProjectsProject_ownerId_idx",
      "btapProjectsProject_ownerId_status_idx",
      "btapProjectsTask_projectId_place_uidx",
      "btap_projects_project_name_unique"
    ])
    sqlite.close()
  })
})
