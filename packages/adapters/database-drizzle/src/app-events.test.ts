// The app's own events, saved with the app's own Drizzle writes, on every kind of database.
import { createBetterApps, defineEvent, defineFeature, eventModel, localIdentity } from "better-apps"
import { and, eq, sql } from "drizzle-orm"
import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite"
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy"
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vite-plus/test"
import { registerCases } from "../../../tooling/adapter-test/test/selection"
import { comments, databases, sqliteSchema, type TestDatabase } from "../test/databases"
import { drizzleAdapter } from "./index"

const duplicate = /UNIQUE constraint failed|duplicate key value|Duplicate entry|Failed query/

describe.each(databases)(
  "app.emit on $name",
  ({ connect, dispose, provider, isSingleConnection, hasNoTransactions }) => {
    let database: TestDatabase
    // Every dialect builds the queries here the same way, so the tests have SQLite's types for all of them.
    let db: SqliteRemoteDatabase
    let tables: typeof sqliteSchema
    let received: string[]
    let publishedAt: unknown
    let app: ReturnType<typeof createApp>

    // The app's posts are the `comment` table and their history is the `reaction` table. No feature declares them here.
    function createApp() {
      return createBetterApps({
        database: drizzleAdapter(database.db, {
          provider,
          schema: database.schema,
          ...database.config
        }),
        identity: localIdentity({ id: "alex", name: "Alex" }),
        features: [],
        events: {
          "post.published": defineEvent<{ postId: string; at?: Date }>(),
          "post.read": defineEvent<{ postId: string }>()
        },
        on: {
          app: {
            "post.published": ({ data }) => {
              received.push(data.postId)
              publishedAt = data.at
            }
          }
        }
      })
    }

    const post = (id: string) => ({
      id,
      subjectId: "blog",
      body: "Hello",
      score: 0,
      pinned: false,
      createdAt: new Date()
    })
    const addPost = (id: string) => db.insert(tables.comment).values(post(id))
    /** Adds a post unless it's there, which MySQL says before the values. */
    const addPostOnce = (id: string) => {
      if (provider !== "mysql") {
        return addPost(id).onConflictDoNothing()
      }
      const insert = db.insert(tables.comment) as unknown as { ignore(): Pick<typeof insert, "ignore" | "values"> } & {
        values(row: ReturnType<typeof post>): PromiseLike<unknown>
      }
      return insert.ignore().values(post(id))
    }
    const publish = (id: string) =>
      db
        .update(tables.comment)
        .set({ pinned: true })
        .where(and(eq(tables.comment.id, id), eq(tables.comment.pinned, false)))
    const addHistory = (postId: string) =>
      db.insert(tables.reaction).values({ id: crypto.randomUUID(), commentId: postId, emoji: "published" })
    const publishOnce = (postId: string) =>
      app.emit("post.published", { postId }, { batch: [publish(postId), addHistory(postId)] })

    const historyOf = async (postId: string) =>
      (await db.select().from(tables.reaction).where(eq(tables.reaction.commentId, postId))).length
    const isPublished = async (postId: string) =>
      (await db.select().from(tables.comment).where(eq(tables.comment.id, postId)))[0]?.pinned
    const waiting = async () => (await db.select().from(tables.btapEvent)).length

    it("commits a follow-up with a retry and reads back only the failed handler on the next attempt", async () => {
      let attempts = 0
      const email = defineFeature({
        id: "email",
        on: {
          app: {
            "post.published": () => {
              attempts += 1
              if (attempts === 1) {
                throw new Error("Offline")
              }
            }
          }
        }
      })
      const publishing = createBetterApps({
        database: drizzleAdapter(database.db, { provider, schema: database.schema, ...database.config }),
        identity: localIdentity({ id: "alex", name: "Alex" }),
        features: [email],
        events: { "post.published": defineEvent<null>(), "post.indexed": defineEvent<null>() },
        on: {
          app: {
            "post.published": (_event, { emit }) => emit("post.indexed", null, { later: true }),
            "post.indexed": () => void received.push("indexed")
          }
        }
      })
      await publishing.emit("post.published", null)
      const where = [{ field: "type", value: "post.published" }]
      expect(await publishing.db.findOne({ model: eventModel, where })).toMatchObject({ retryFor: ["email:on"] })
      expect(await publishing.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
      expect(received).toEqual(["indexed"])
      await publishing.db.updateMany({ model: eventModel, where, update: { availableAt: new Date(0) } })
      expect(await publishing.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
      expect(attempts).toBe(2)
      expect(await waiting()).toBe(0)
    })

    beforeEach(async () => {
      database = await connect()
      db = database.db as SqliteRemoteDatabase
      tables = database.schema as typeof sqliteSchema
      received = []
      app = createApp()
      await addPost("p1")
    })
    afterEach(async () => database.close?.())
    afterAll(async () => dispose?.())

    it("saves the app's writes and the event together, once", async () => {
      expect(await publishOnce("p1")).toBe(true)
      expect(await publishOnce("p1")).toBe(false)
      expect(await isPublished("p1")).toBe(true)
      expect(await historyOf("p1")).toBe(1)
      expect(received).toEqual(["p1"])
      expect(await waiting()).toBe(0)
    })

    it("gives a handler an event's date as text, as its type says", async () => {
      const at = new Date("2027-01-02T03:04:05.678Z")
      await app.emit("post.published", { postId: "p1", at })
      expect(publishedAt).toBe(at.toISOString())
    })

    it("saves nothing and throws the database's error when a write fails, whichever it is", async () => {
      await addPost("p2")
      await expect(
        app.emit("post.published", { postId: "p1" }, { batch: [publish("p1"), addPost("p2")] })
      ).rejects.toThrow(duplicate)
      await expect(
        app.emit("post.published", { postId: "p1" }, { batch: [addPost("p2"), publish("p1")] })
      ).rejects.toThrow(duplicate)
      expect(await isPublished("p1")).toBe(false)
      expect(received).toEqual([])
      expect(await waiting()).toBe(0)
    })

    it("takes a form that's sent twice once", async () => {
      const send = () => app.emit("post.published", { postId: "form" }, { batch: [addPostOnce("form")] })
      expect([await send(), await send()]).toEqual([true, false])
      expect(received).toEqual(["form"])
    })

    it("counts the rows of a first write that adds several or removes one", async () => {
      const both = db.insert(tables.comment).values([post("a"), post("b")])
      expect(await app.emit("post.published", { postId: "a" }, { batch: [both] })).toBe(true)
      const removal = () => db.delete(tables.comment).where(eq(tables.comment.id, "a"))
      expect(await app.emit("post.published", { postId: "a" }, { batch: [removal()] })).toBe(true)
      expect(await app.emit("post.published", { postId: "a" }, { batch: [removal()] })).toBe(false)
    })

    registerCases(provider !== "mysql", () => {
      it("counts the rows of a first write that already returns some", async () => {
        const publishReturning = () => {
          const batch = [publish("p1").returning({ id: tables.comment.id })] as const
          return app.emit("post.published", { postId: "p1" }, { batch })
        }
        expect([await publishReturning(), await publishReturning()]).toEqual([true, false])
      })
    })

    it("saves the app's writes with the same answer when nobody listens", async () => {
      const read = () => app.emit("post.read", { postId: "p1" }, { batch: [publish("p1"), addHistory("p1")] })
      expect([await read(), await read()]).toEqual([true, false])
      expect(await historyOf("p1")).toBe(1)
    })

    registerCases(!isSingleConnection, () => {
      it("lets one of ten through at once", async () => {
        const answers = await Promise.all(Array.from({ length: 10 }, () => publishOnce("p1")))
        expect(answers.filter(Boolean)).toHaveLength(1)
        expect(await historyOf("p1")).toBe(1)
        expect(received).toEqual(["p1"])
      })
    })

    it("refuses anything but a write before it saves something", async () => {
      const refused = [db.select().from(tables.comment), Promise.resolve(), db.update(tables.comment), sql`select 1`]
      for (const item of refused) {
        const batch = [publish("p1"), item as PromiseLike<unknown>] as const
        await expect(app.emit("post.published", { postId: "p1" }, { batch })).rejects.toThrow(
          "takes Drizzle's inserts, updates and deletes"
        )
      }
      expect(await isPublished("p1")).toBe(false)
    })

    registerCases(!hasNoTransactions, () => {
      describe("in a transaction of the app's own", () => {
        it("saves the event with it, for the next delivery run", async () => {
          await db.transaction(async (tx) => {
            await tx.update(tables.comment).set({ pinned: true }).where(eq(tables.comment.id, "p1"))
            expect(await app.emit("post.published", { postId: "p1" }, { tx })).toBe(true)
          })
          expect(received).toEqual([])
          expect(await waiting()).toBe(1)
          expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
          expect(received).toEqual(["p1"])
        })

        it("undoes the event with it", async () => {
          const undone = db.transaction(async (tx) => {
            await app.emit("post.published", { postId: "p1" }, { tx })
            throw new Error("Changed my mind")
          })
          await expect(undone).rejects.toThrow("Changed my mind")
          expect(await waiting()).toBe(0)
        })

        it("lets a feature that hears every event read what the transaction has written so far", async () => {
          const heard: unknown[] = []
          const listening = createBetterApps({
            database: drizzleAdapter(database.db, {
              provider,
              schema: { ...database.schema, btapCommentsComment: tables.comment },
              ...database.config
            }),
            identity: localIdentity({ id: "alex", name: "Alex" }),
            features: [
              comments,
              defineFeature({
                id: "digest",
                onAny: {
                  wants: async (events, { db: reading }) => {
                    const published = await reading.findMany<{ id: string }>({
                      model: "comments.comment",
                      where: [{ field: "pinned", value: true }]
                    })
                    return events.map(({ data }) =>
                      published.some(({ id }) => id === (data as { postId: string }).postId)
                    )
                  },
                  handle: ({ data }) => void heard.push(data)
                }
              })
            ],
            events: { "post.edited": defineEvent<{ postId: string; edit: number }>({ getOrgId: () => null }) }
          })
          await db.transaction(async (tx) => {
            await listening.emit("post.edited", { postId: "p1", edit: 1 }, { tx })
            await tx.update(tables.comment).set({ pinned: true }).where(eq(tables.comment.id, "p1"))
            await listening.emit("post.edited", { postId: "p1", edit: 2 }, { tx })
          })
          expect(await waiting()).toBe(1)
          await listening.deliverEvents()
          expect(heard).toEqual([{ postId: "p1", edit: 2 }])
        })
      })
    })

    it("refuses a `tx` that isn't a transaction", async () => {
      await expect(app.emit("post.published", { postId: "p1" }, { tx: database.db })).rejects.toThrow(
        "the transaction that Drizzle hands to `db.transaction`"
      )
      expect(await waiting()).toBe(0)
    })
  }
)

// Drizzle ends a transaction of these as soon as its function returns, so what's saved after an `await` isn't in it.
describe("a SQLite driver that answers at once", () => {
  it("refuses a transaction of the app's own before it saves anything", async () => {
    const { db, config, close } = await databases.find(({ name }) => name === "SQLite that answers at once")!.connect()
    const app = createBetterApps({
      database: drizzleAdapter(db, { provider: "sqlite", schema: sqliteSchema, ...config }),
      identity: localIdentity({ id: "alex", name: "Alex" }),
      features: [],
      events: { "post.removed": defineEvent() },
      on: { app: { "post.removed": () => undefined } }
    })
    const own = db as DrizzleSqliteDODatabase<typeof sqliteSchema>
    const emitted = own.transaction((tx) => app.emit("post.removed", {}, { tx }))
    await expect(emitted).rejects.toThrow("can't keep a transaction open")
    expect(own.select().from(sqliteSchema.btapEvent).all()).toEqual([])
    await close?.()
  })
})
