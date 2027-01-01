import {
  BetterAppsError,
  defineEvent,
  defineFeature,
  eventModel,
  setupFeature,
  type BetterAppsEvent,
  type DatabaseAdapter,
  type Row,
  type StandardSchemaV1
} from "better-apps"
import { eq } from "drizzle-orm"
import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import { describe, expect, it } from "vite-plus/test"
import { registerCases } from "../../adapter-test/test/selection.js"
import { isSqlite, testDatabase } from "./databases.js"
import { testIdentity, testUserHeader } from "./identity.js"
import { createTestApp } from "./index.js"
import { recordTelemetry } from "./telemetry.js"
import { databaseTests, libraryTests } from "./vitest.js"

const taskFeature = setupFeature({ events: { "task.created": defineEvent<{ taskId: string; title: string }>() } })
const tasks = taskFeature.defineFeature({
  id: "tasks",
  schema: {
    project: { fields: { name: { type: "string", unique: true } } },
    task: {
      fields: {
        projectId: { type: "string", references: { model: "project", field: "id" }, index: true },
        title: { type: "string" },
        status: { type: ["open", "done"] },
        estimate: { type: "number", required: false },
        done: { type: "boolean", defaultValue: false },
        dueAt: { type: "date", required: false },
        details: { type: "json", required: false },
        labels: { type: "string[]", required: false },
        points: { type: "number[]", required: false, fieldName: "story_points" }
      },
      indexes: [{ fields: ["projectId", "status"], unique: false }]
    }
  },
  http: { create: { method: "POST", path: "/" } },
  actions: {
    create: taskFeature.defineAction({
      input: {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: (value) => ({ value: value as { id: string; title: string } })
        }
      } as StandardSchemaV1<{ id: string; title: string }>,
      handler: async ({ input, db, actor, emit }) => {
        if (!actor) {
          throw new BetterAppsError("UNAUTHENTICATED", "Sign in to create tasks.")
        }
        emit("task.created", { taskId: input.id, title: input.title })
        const [task] = await db.batch([
          {
            type: "create",
            model: "tasks.task",
            data: { id: input.id, projectId: "p1", title: input.title, status: "open" }
          }
        ])
        return task as Row
      }
    })
  }
})

/** What Drizzle says of one query that breaks a rule, or SQLite and D1 of a batch. */
const refused = /Failed query|constraint failed|duplicate key/

describe("testDatabase", () => {
  it("creates every table and stores every field type", async () => {
    const { app } = createTestApp({ features: [tasks] })
    await app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    const dueAt = new Date("2026-03-04T05:06:07.890Z")
    const created = await app.db.create({
      model: "tasks.task",
      data: {
        projectId: "p1",
        title: "Write docs",
        status: "open",
        estimate: 2,
        dueAt,
        details: { owner: "ada" },
        labels: ["docs"],
        points: [1, 2]
      }
    })
    expect(
      await app.db.findOne({ model: "tasks.task", where: [{ field: "id", value: created.id as string }] })
    ).toEqual({
      ...created,
      projectId: "p1",
      title: "Write docs",
      status: "open",
      estimate: 2,
      done: false,
      dueAt,
      details: { owner: "ada" },
      labels: ["docs"],
      points: [1, 2]
    })
  })

  it("enforces required fields, unique fields and references", async () => {
    const { app } = createTestApp({ features: [tasks] })
    await app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    // Drizzle wraps the error of a single query and keeps the database's as the cause, which each words its own way.
    const failsWith = (message: RegExp) => ({
      cause: expect.objectContaining({ message: expect.stringMatching(message) })
    })
    await expect(app.db.create({ model: "tasks.project", data: { name: "Launch" } })).rejects.toMatchObject(
      failsWith(/unique|duplicate/i)
    )
    await expect(
      app.db.create({ model: "tasks.task", data: { projectId: "p1", status: "open" } })
    ).rejects.toMatchObject(failsWith(/title/i))
    await expect(
      app.db.create({ model: "tasks.task", data: { projectId: "missing", title: "Orphan", status: "open" } })
    ).rejects.toMatchObject(failsWith(/foreign key/i))

    await app.db.create({ model: "tasks.task", data: { projectId: "p1", title: "Ship", status: "open" } })
    await app.db.deleteMany({ model: "tasks.project", where: [{ field: "id", value: "p1" }] })
    expect(await app.db.count({ model: "tasks.task" })).toBe(0)
  })

  registerCases(isSqlite, () => {
    it("creates the declared indexes", () => {
      const { database } = createTestApp({ features: [tasks] })
      const indexes = database.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'btapTasksTask'")
        .all()
      expect(indexes.map((index) => index.name)).toEqual(
        expect.arrayContaining(["btapTasksTask_projectId_idx", "btapTasksTask_projectId_status_idx"])
      )
    })
  })

  it("uses the names that a feature gives its columns", async () => {
    const notes = defineFeature({
      id: "notes",
      schema: {
        note: {
          fields: { slug: { type: "string", fieldName: "url_slug" }, rank: { type: "number", required: false } },
          indexes: [{ fields: ["slug"], unique: true }]
        }
      }
    })
    const { app, database } = createTestApp({ features: [notes] })
    const asked: string[] = []
    database.onStatement((sql) => void asked.push(sql))
    await app.db.create({ model: "notes.note", data: { slug: "a" } })
    await expect(app.db.create({ model: "notes.note", data: { slug: "a" } })).rejects.toThrow(refused)
    expect(await app.db.findMany({ model: "notes.note" })).toMatchObject([{ slug: "a", rank: null }])
    expect(asked[0]).toMatch(/note.*url_slug/i)
  })

  it("keeps a date after January 19, 2038 to the millisecond, which a timestamp in MySQL can't hold", async () => {
    const reminders = defineFeature({
      id: "reminders",
      schema: { reminder: { fields: { at: { type: "date", index: true } } } }
    })
    const { app } = createTestApp({ features: [reminders] })
    const at = new Date("2060-02-29T23:59:59.987Z")
    await app.db.create({ model: "reminders.reminder", data: { at } })
    const later = [{ field: "at", operator: "gt" as const, value: new Date("2038-01-19T03:14:08.000Z") }]
    expect(await app.db.findMany({ model: "reminders.reminder", where: later })).toMatchObject([{ at }])
  })

  it("starts each app without rows, and keeps apart those that are there at once", async () => {
    // More than the databases that tests take turns with, so some of them are used again.
    for (let round = 0; round < 8; round += 1) {
      const { app } = createTestApp({ features: [tasks] })
      expect(await app.db.count({ model: "tasks.project" })).toBe(0)
      await app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    }
    const [one, two] = [createTestApp({ features: [tasks] }), createTestApp({ features: [tasks] })]
    await one.app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    expect(await two.app.db.count({ model: "tasks.project" })).toBe(0)
  })

  it("makes the writes fail that a test asks for, without saving anything of them", async () => {
    const { app, database } = createTestApp({ features: [tasks] })
    const project = (id: string) => ({ type: "create", model: "tasks.project", data: { id, name: id } }) as const
    const recover = database.onWrite((operation) => {
      if (operation.type === "create" && operation.data.id === "p2") {
        throw new Error("The disk is full")
      }
    })
    await expect(app.db.batch([project("p1"), project("p2")])).rejects.toThrow("The disk is full")
    await expect(app.db.batchWith({ queries: [], operations: [project("p2")] })).rejects.toThrow("The disk is full")
    await expect(app.db.create(project("p2"))).rejects.toThrow("The disk is full")
    expect(await app.db.count({ model: "tasks.project" })).toBe(0)
    await app.db.create(project("p3"))
    recover()
    await app.db.create(project("p2"))
    expect(await app.db.count({ model: "tasks.project" })).toBe(2)
  })

  it.each([
    ["createMany", async (db: DatabaseAdapter) => db.createMany({ model: "tasks.project", data: [{ name: "New" }] })],
    [
      "update",
      async (db: DatabaseAdapter) => db.update({ model: "tasks.project", where: [], update: { name: "New" } })
    ],
    [
      "updateMany",
      async (db: DatabaseAdapter) => db.updateMany({ model: "tasks.project", where: [], update: { name: "New" } })
    ],
    [
      "incrementOne",
      async (db: DatabaseAdapter) => db.incrementOne({ model: "tasks.project", where: [], increment: { size: 1 } })
    ],
    [
      "consumeOne",
      async (db: DatabaseAdapter) => db.consumeOne({ model: "tasks.project", where: [{ field: "id", value: "one" }] })
    ],
    ["deleteMany", async (db: DatabaseAdapter) => db.deleteMany({ model: "tasks.project", where: [] })]
  ])("makes %s fail too", async (type, write) => {
    const { app, database } = createTestApp({ features: [tasks] })
    await app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    database.onWrite((operation) => {
      if (operation.type === type) {
        throw new Error("The disk is full")
      }
    })
    await expect(write(app.db)).rejects.toThrow("The disk is full")
    expect(await app.db.findMany({ model: "tasks.project" })).toMatchObject([{ id: "p1", name: "Launch" }])
  })

  it("lets a test save something right before a write", async () => {
    const { app, database } = createTestApp({ features: [tasks] })
    const project = (id: string, name: string) =>
      ({ type: "create", model: "tasks.project", data: { id, name } }) as const
    const stop = database.onWrite(async () => {
      stop()
      await app.db.create(project("p1", "Launch"))
    })
    await expect(app.db.batch([project("p2", "Party"), project("p3", "Launch")])).rejects.toThrow(refused)
    expect(await app.db.findMany({ model: "tasks.project" })).toMatchObject([{ id: "p1" }])
  })

  it("tells of every statement until it's asked to stop", async () => {
    const { app, database } = createTestApp({ features: [tasks] })
    await app.db.count({ model: "tasks.project" })
    const asked: string[] = []
    const stop = database.onStatement((sql) => void asked.push(sql))
    await app.db.count({ model: "tasks.project" })
    await app.db.batch([{ type: "deleteMany", model: "tasks.project", where: [{ field: "id", value: "p1" }] }])
    stop()
    await app.db.count({ model: "tasks.project" })
    // Postgres and MySQL begin and end a transaction as well.
    expect(asked.filter((sql) => !/^(begin|commit)$/i.test(sql))).toEqual([
      expect.stringMatching(/^select count.*project/i),
      expect.stringMatching(/^delete.*project/i)
    ])
  })

  it("reads several tables at once", async () => {
    const { app, database } = createTestApp({ features: [tasks] })
    await app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    await app.db.create({ model: "tasks.task", data: { id: "t1", projectId: "p1", title: "Ship", status: "open" } })
    expect(await database.readAtOnce(["tasks.project", "tasks.task"])).toMatchObject([[{ id: "p1" }], [{ id: "t1" }]])
  })

  it("is created by createBetterApps", () => {
    expect(() => testDatabase().sqlite).toThrow("created when createBetterApps runs")
  })

  registerCases(!isSqlite, () => {
    it("refuses what only SQLite has", () => {
      expect(() => createTestApp({ features: [tasks] }).database.sqlite).toThrow("Skip the test unless `isSqlite`.")
    })
  })
})

describe("createTestApp", () => {
  const users = [
    { id: "ada", name: "Ada Lovelace", email: "ada@example.com", orgId: "acme", roles: ["admin"] },
    { id: "grace", name: "Grace Hopper", orgId: "acme" },
    { id: "linus", name: "Linus", orgId: "other" }
  ]

  registerCases(isSqlite, () => {
    it("sends the app's own events, saved with writes to the app's own tables", async () => {
      const received: string[] = []
      const { app, database, identity } = createTestApp({
        features: [],
        users,
        events: { "invoice.paid": defineEvent<{ invoiceId: string }>() },
        on: {
          app: { "invoice.paid": ({ data, actor }) => void received.push(`${data.invoiceId} by ${actor?.userId}`) }
        }
      })
      const invoices = sqliteTable("invoice", { id: text("id").primaryKey(), status: text("status").notNull() })
      database.sqlite.exec("CREATE TABLE invoice (id TEXT PRIMARY KEY, status TEXT NOT NULL)")
      await database.db.insert(invoices).values({ id: "i1", status: "sent" })

      const batch = [database.db.update(invoices).set({ status: "paid" }).where(eq(invoices.status, "sent"))] as const
      expect(await app.emit("invoice.paid", { invoiceId: "i1" }, { batch, actor: identity.actor("grace") })).toBe(true)
      expect(await database.db.select().from(invoices)).toEqual([{ id: "i1", status: "paid" }])
      expect(received).toEqual(["i1 by grace"])
    })
  })

  function audited() {
    const received: BetterAppsEvent[] = []
    const audit = defineFeature({
      id: "audit",
      on: { tasks: { "task.created": (event) => void received.push(event) } }
    })
    const { app, database, identity } = createTestApp({ features: [tasks, audit], users })
    return { app, database, identity, received }
  }

  it("runs actions over HTTP as the user a request names", async () => {
    const { app, identity, received } = audited()
    await app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    const response = await app.handler(
      new Request("https://app.test/api/apps/tasks", {
        method: "POST",
        headers: { "content-type": "application/json", ...identity.headers("ada") },
        body: JSON.stringify({ id: "t1", title: "Ship" })
      })
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ id: "t1", title: "Ship", status: "open" })
    expect(received).toMatchObject([
      { type: "task.created", data: { taskId: "t1", title: "Ship" }, actor: { userId: "ada" } }
    ])
  })

  it("rolls back the change and its events together", async () => {
    const { app, identity, received } = audited()
    await app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    await app.api.tasks.create({ id: "t1", title: "Ship" }, { actor: identity.actor("ada") })
    await expect(app.api.tasks.create({ id: "t1", title: "Again" }, { actor: identity.actor("ada") })).rejects.toThrow(
      refused
    )
    expect(await app.db.count({ model: "tasks.task" })).toBe(1)
    expect(received).toHaveLength(1)
    expect(await app.db.count({ model: eventModel })).toBe(0)
  })

  it("keeps events a subscriber fails on in the outbox", async () => {
    const flaky = defineFeature({
      id: "flaky",
      on: {
        tasks: {
          "task.created": () => {
            throw new Error("Subscriber down")
          }
        }
      }
    })
    const errors: unknown[] = []
    const { app, identity } = createTestApp({
      features: [tasks, flaky],
      users,
      onError: (error) => void errors.push(error)
    })
    await app.db.create({ model: "tasks.project", data: { id: "p1", name: "Launch" } })
    await app.api.tasks.create({ id: "t1", title: "Ship" }, { actor: identity.actor("ada") })
    expect(errors).toHaveLength(1)
    const [stored] = await app.db.findMany({ model: eventModel })
    expect(stored).toMatchObject({ feature: "tasks", type: "task.created", attempts: 1, lastError: "Subscriber down" })
    expect(((stored as Row).availableAt as Date).getTime()).toBeGreaterThan(Date.now())
  })

  it("rejects writes from signed-out requests", async () => {
    const { app } = audited()
    const response = await app.handler(
      new Request("https://app.test/api/apps/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "t1", title: "Ship" })
      })
    )
    expect(response.status).toBe(401)
  })
})

describe("testIdentity", () => {
  const identity = testIdentity([
    { id: "ada", name: "Ada Lovelace", email: "ada@example.com", orgId: "acme", roles: ["admin"] },
    { id: "grace", name: "Grace Hopper", orgId: "acme" },
    { id: "solo", name: "Solo" }
  ])

  it("acts as the user a request's header names", async () => {
    const request = new Request("https://app.test/", { headers: identity.headers("ada") })
    expect(await identity.getActor(request)).toEqual({ userId: "ada", orgId: "acme", roles: ["admin"] })
    expect(await identity.getActor(new Request("https://app.test/"))).toBeNull()
    expect(
      await identity.getActor(new Request("https://app.test/", { headers: { [testUserHeader]: "nobody" } }))
    ).toBeNull()
  })

  it("rejects users it doesn't have", () => {
    expect(() => identity.actor("nobody")).toThrow('There is no test user "nobody".')
    expect(() => identity.headers("nobody")).toThrow('There is no test user "nobody".')
  })

  it("builds actors for an organization's members only", async () => {
    expect(await identity.getActorsFor(["ada", "solo", "nobody"], "acme")).toEqual([
      { userId: "ada", orgId: "acme", roles: ["admin"] }
    ])
    expect(await identity.getActorsFor(["solo"], null)).toEqual([{ userId: "solo", orgId: null, roles: [] }])
  })

  it("says whose address is verified and who signed in anonymously, for the users that set it", async () => {
    const people = testIdentity([
      { id: "ada", email: "ada@example.com", emailVerified: true },
      { id: "bob", email: "bob@example.com", emailVerified: false },
      { id: "carol", email: "carol@example.com" },
      { id: "visitor", anonymous: true }
    ])
    const users = await people.getUsers?.(["ada", "bob", "carol"])
    expect(users?.map((user) => user.emailVerified)).toEqual([true, false, undefined])
    expect(people.actor("visitor")).toEqual({ userId: "visitor", orgId: null, roles: [], anonymous: true })
    expect(people.actor("ada")).toStrictEqual({ userId: "ada", orgId: null, roles: [] })
  })

  it("lists an organization's members who have a role, and says when there are more", async () => {
    const board = testIdentity([
      { id: "ada", orgId: "acme", roles: ["board", "admin"] },
      { id: "bob", orgId: "acme", roles: ["admin"] },
      { id: "cai", orgId: "acme", roles: ["board"] },
      { id: "gus", orgId: "globex", roles: ["board"] }
    ])
    const list = (limit: number) => board.listMembers?.({ orgId: "acme", role: "board", limit })
    expect(await list(2)).toEqual({ userIds: ["ada", "cai"], hasMore: false })
    expect(await list(1)).toEqual({ userIds: ["ada"], hasMore: true })
  })

  it("looks up and searches users", async () => {
    expect(await identity.getUsers?.(["grace", "nobody"])).toEqual([
      { id: "grace", name: "Grace Hopper", email: null, image: null }
    ])
    expect(await identity.searchUsers?.("example", { orgId: "acme" })).toMatchObject([{ id: "ada" }])
    expect(await identity.searchUsers?.("o", { orgId: "acme", limit: 1 })).toMatchObject([{ id: "ada" }])
    expect(await identity.searchUsers?.("solo", { orgId: "acme" })).toEqual([])
  })
})

describe("recordTelemetry", () => {
  it("keeps what an app records, in the order that it started, and what failed", async () => {
    const { telemetry, spans } = recordTelemetry()
    const { app, identity } = createTestApp({ features: [tasks], users: [{ id: "alex" }], telemetry })
    const task = { id: "t1", title: "Call the bank" }
    await expect(app.api.tasks.create(task, { actor: identity.actor("alex") })).rejects.toThrow(refused)
    const call = { "better_apps.feature": "tasks", "better_apps.call": "create", "better_apps.source": "api" }
    // The task's project isn't there, so the database refuses it.
    expect(spans[0]).toEqual({
      name: "tasks.create",
      attributes: { ...call, "error.type": expect.any(String) as string },
      isFailed: true
    })
    expect(spans.slice(1)).toMatchObject([{ name: "batch btap_tasks_task", isFailed: true }])
  })
})

describe("libraryTests", () => {
  it("keeps the database timeout and excludes tests when a package adds coverage exclusions", () => {
    const { test } = libraryTests({ tsx: true, ...databaseTests("postgres"), coverageExclude: ["src/worker.ts"] })
    expect(test?.testTimeout).toBe(120_000)
    expect(test?.include).toEqual(["src/**/*.test.{ts,tsx}"])
    expect(test?.coverage).toMatchObject({
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/worker.ts"]
    })
  })
})

describe("databaseTests", () => {
  it("runs on SQLite unless a mode names another database", () => {
    expect(databaseTests("test")).toEqual({
      testTimeout: 30_000,
      hookTimeout: 30_000,
      expect: { poll: { timeout: 20_000 } },
      env: { BETTER_APPS_TEST_DATABASE: "sqlite" }
    })
    expect(databaseTests("d1")).not.toHaveProperty("globalSetup")
    expect(databaseTests("d1").env).toEqual({ BETTER_APPS_TEST_DATABASE: "d1" })
    expect(databaseTests("postgres")).toMatchObject({
      env: { BETTER_APPS_TEST_DATABASE: "postgres" },
      globalSetup: [expect.stringMatching(/startServer\.js$/)]
    })
  })

  it("refuses a database it doesn't know, instead of running on SQLite", () => {
    expect(() => databaseTests("postgress")).toThrow("Use one of sqlite, d1, postgres, neon, mysql.")
  })
})
