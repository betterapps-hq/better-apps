import { createTestApp } from "@better-apps/testing"
import type { TestDatabase } from "@better-apps/testing/database"
import {
  defineEvent,
  defineFeature,
  maxIdLength,
  setupFeature,
  type BetterAppsEvent,
  type DatabaseAdapter,
  type EventHandler,
  type SubjectDefinition
} from "better-apps"
import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { isStored, setup as setupApp, subjects, users } from "../test/app.js"
import type { AttachmentsEventData } from "./events.js"
import { attachmentEvents, attachmentModel, attachments, fileModel, memoryStorage, moveModel } from "./index.js"

// Comments' subject types and events, as @better-apps/comments declares them, without its tables.
function withComments() {
  const threads = new Map([["t-1", { orgId: "acme", comments: new Set(["c-1", "c-2"]) }]])
  // `failOnce` fails the next delivery of that event to the feed once, as a crash would.
  const hooks: { failOnce?: string | undefined } = {}
  const threadOf = (commentId: string) => [...threads].find(([, thread]) => thread.comments.has(commentId))
  const subject = (find: (id: string) => { orgId: string } | undefined): SubjectDefinition => ({
    canView: ({ actor, subjectId }) => actor.orgId === find(subjectId)?.orgId,
    getOrgId: ({ subjectId }) => find(subjectId)?.orgId ?? null
  })
  const fakeEvents = {
    "comment.deleted": defineEvent(),
    "thread.deleted": defineEvent(),
    "thread.moved": defineEvent()
  }
  const own = setupFeature({ events: fakeEvents })
  const fake = own.defineFeature({
    id: "comments",
    subjects: {
      "comments.thread": subject((id) => threads.get(id)),
      "comments.comment": subject((id) => threadOf(id)?.[1])
    },
    actions: {
      emit: own.defineAction({
        serverOnly: true,
        handler: async ({ input, emit }) => {
          const { type, data } = input as { type: keyof typeof fakeEvents; data: unknown }
          emit(type, data)
        }
      })
    }
  })
  const storage = memoryStorage()
  const feature = attachments({ storage, subjects: { "comments.comment": {}, "comments.thread": {} } })
  const delivered: BetterAppsEvent[] = []
  const record: EventHandler = (event) => {
    if (hooks.failOnce === event.type) {
      hooks.failOnce = undefined
      throw new Error("Crashed")
    }
    delivered.push(event)
  }
  const feed = defineFeature({
    id: "feed",
    on: {
      attachments: Object.fromEntries(Object.keys(attachmentEvents).map((type) => [type, record])),
      comments: { "thread.moved": record }
    }
  })
  const { app, database, identity } = createTestApp({ subjects, features: [feature, fake, feed], users })
  const as = (userId: "bob") => ({ actor: identity.actor(userId) })
  const count = async (model: string) => app.db.count({ model, where: model === fileModel ? isStored : [] })
  /** How many attachments, and how many files, are in an organization. */
  const inOrg = async (orgId: string) =>
    Promise.all(
      [attachmentModel, fileModel].map(async (model) =>
        app.db.count({ model, where: [{ field: "orgId", value: orgId }] })
      )
    )
  // Where attachments expect the thread to be, from the move they follow, or deleted.
  const turn = async (threadId: string) =>
    app.db.findOne({
      model: moveModel,
      where: [{ field: "id", value: threadId }],
      select: ["toOrgId", "deleted"]
    })
  /** Puts a file on a comment or thread, as a person posting it. */
  const attach = async (subjectType: "comments.comment" | "comments.thread", subjectId: string) => {
    const created = await app.api.attachments.createUpload(
      { subjectType, subjectId, name: "a.txt", contentType: "text/plain", size: 1 },
      as("bob")
    )
    await storage.put(`attachments/${created.file.id}`, "a", { size: 1, contentType: "text/plain" })
    return app.api.attachments.completeUpload({ fileId: created.file.id }, as("bob"))
  }
  return {
    api: app.api.attachments,
    emit: app.api.comments.emit,
    deliver: () => app.deliverEvents(),
    attach,
    threads,
    hooks,
    storage,
    database,
    db: app.db,
    count,
    inOrg,
    turn,
    events: (type: string) => delivered.filter((event) => event.type === type)
  }
}

const backdated = { createdAt: new Date(Date.now() - 60 * 24 * 60 * 60_000) }
const moved = (threadId: string, toOrgId: string, commentIds: string[], fromOrgId = "acme") => ({
  type: "thread.moved",
  data: { thread: { id: threadId, orgId: toOrgId }, fromOrgId, commentIds }
})

// Runs `land` once, after a move reads its thread's turn and before the batch that writes it, outside that batch.
function beforeTurnWrite(
  { database, db }: ReturnType<typeof withComments>,
  land: (db: DatabaseAdapter) => Promise<unknown>
) {
  let isRead = false
  let landed = false
  database.onStatement((sql) => {
    isRead ||= /^select .* from ["`]btap_?attachments_?move["`]/i.test(sql)
  })
  database.onWrite(async ({ type, model }) => {
    if (isRead && !landed && model === moveModel && type !== "deleteMany") {
      landed = true
      await land(db)
    }
  })
  return () => landed
}

// Delivers again once a failed delivery's backoff has passed.
async function deliverLater(setup: ReturnType<typeof withComments>) {
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    vi.setSystemTime(Date.now() + 60_000)
    await setup.deliver()
    await setup.deliver()
  } finally {
    vi.useRealTimers()
  }
}

/** Ids, from every table, that MySQL's 36-character `id` columns would refuse. */
async function longIds(database: TestDatabase, models: readonly string[]) {
  const tables = await database.readAtOnce(models)
  return tables.flatMap((rows, index) =>
    rows.flatMap(({ id }) => (String(id).length > 36 ? [`${models[index]}: ${String(id)}`] : []))
  )
}

/** A thread in acme with 60 comments of two files each, 120 in all, so a move takes two pages: 100, then 20. */
async function busyThread(setup: ReturnType<typeof withComments>) {
  const ids = Array.from({ length: 60 }, (_, index) => `big-${index}`)
  setup.threads.set("t-big", { orgId: "acme", comments: new Set(ids) })
  const now = new Date()
  const links = ids.flatMap((subjectId) => [0, 1].map((slot) => ({ subjectId, slot, fileId: `${subjectId}-${slot}` })))
  await setup.db.createMany({
    model: fileModel,
    data: links.map(({ fileId }) => ({
      id: fileId,
      orgId: "acme",
      createdBy: "bob",
      name: "a.txt",
      contentType: "text/plain",
      size: 1,
      storageKey: `attachments/${fileId}`,
      status: "ready",
      uploadClosesAt: now,
      createdAt: now
    }))
  })
  await setup.db.createMany({
    model: attachmentModel,
    data: links.map(({ subjectId, slot, fileId }) => ({
      fileId,
      orgId: "acme",
      subjectType: "comments.comment",
      subjectId,
      position: slot,
      slot,
      createdBy: "bob",
      createdAt: now
    }))
  })
  return ids
}

describe("with comments", () => {
  it("removes a deleted comment's files", async () => {
    const { emit, attach, storage, count } = withComments()
    await attach("comments.comment", "c-1")
    await attach("comments.comment", "c-2")
    await emit({ type: "comment.deleted", data: { comment: { id: "c-1" } } })
    expect(await count(attachmentModel)).toBe(1)
    expect(storage.objects.size).toBe(1)
  })

  it("removes a deleted thread's files, and its comments'", async () => {
    const { emit, attach, count, events } = withComments()
    await attach("comments.thread", "t-1")
    await attach("comments.comment", "c-1")
    await attach("comments.comment", "c-2")
    await emit({ type: "thread.deleted", data: { thread: { id: "t-1", orgId: "acme" }, commentIds: ["c-1", "c-2"] } })
    expect([await count(attachmentModel), await count(fileModel)]).toEqual([0, 0])
    expect(events("subject.changed")).toHaveLength(3)
  })

  it("moves a thread's files with it, and stops when it moved again", async () => {
    const { emit, attach, threads, api, events } = withComments()
    await attach("comments.comment", "c-1")
    threads.set("t-1", { orgId: "globex", comments: new Set(["c-1", "c-2"]) })
    await emit({
      type: "thread.moved",
      data: { thread: { id: "t-1", orgId: "acme" }, commentIds: ["c-1", "c-2"], fromOrgId: "globex" }
    })
    expect(events("subject.moved")).toHaveLength(0)
    await emit({
      type: "thread.moved",
      data: { thread: { id: "t-1", orgId: "globex" }, commentIds: ["c-1", "c-2"], fromOrgId: "acme" }
    })
    expect(events("subject.moved")).toHaveLength(1)
    const { files: listed } = await api.listFiles({ subjectType: "comments.comment", subjectIds: ["c-1"] })
    expect(listed["c-1"]?.map((file) => file.orgId)).toEqual(["globex"])
  })

  it("moves the files of a thread's comments that are left when its first comment was deleted", async () => {
    const { emit, attach, threads, api } = withComments()
    await attach("comments.comment", "c-1")
    await attach("comments.comment", "c-2")
    // c-1 is deleted, and its own cleanup hasn't run yet, when the thread moves.
    threads.set("t-1", { orgId: "globex", comments: new Set(["c-2"]) })
    await emit({
      type: "thread.moved",
      data: { thread: { id: "t-1", orgId: "globex" }, commentIds: ["c-1", "c-2"], fromOrgId: "acme" }
    })
    const { files: listed } = await api.listFiles({ subjectType: "comments.comment", subjectIds: ["c-2"] })
    expect(listed["c-2"]?.map((file) => file.orgId)).toEqual(["globex"])
  })

  it("keeps moving a thread's comments over several runs when the next one is deleted between them", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids))
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    // The comment where the next run starts is deleted before it.
    const next = [...ids].sort()[50] as string
    setup.threads.get("t-big")?.comments.delete(next)
    await setup.deliver()
    expect(await setup.inOrg("globex")).toEqual([120, 120])
    expect(await setup.inOrg("acme")).toEqual([0, 0])
  })

  it("finds the last file of a thread with very many comments in one delivery", async () => {
    const { emit, attach, threads, count } = withComments()
    const commentIds = Array.from({ length: 2000 }, (_, index) => `many-${index}`)
    threads.set("t-many", { orgId: "acme", comments: new Set(commentIds) })
    await attach("comments.comment", "many-1999")
    await emit({ type: "thread.deleted", data: { thread: { id: "t-many", orgId: "acme" }, commentIds } })
    expect(await count(attachmentModel)).toBe(0)
  })

  it("fails an older move's page when a newer move lands after its check, keeping the newer move's work", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids))
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    // Once the next page has passed its check and read its attachments, the thread moves to initech, and the newer move
    // takes the turn and moves every file there, so only the page's batch can tell.
    const landed = beforeTurnWrite(setup, async (db) => {
      setup.threads.set("t-big", { orgId: "initech", comments: new Set(ids) })
      await db.updateMany({ model: moveModel, where: [], update: { toOrgId: "initech" } })
      await db.updateMany({ model: attachmentModel, where: [], update: { orgId: "initech" } })
      await db.updateMany({ model: fileModel, where: [], update: { orgId: "initech" } })
    })
    await setup.deliver()
    await setup.deliver()
    expect(landed()).toBe(true)
    expect(await setup.inOrg("initech")).toEqual([120, 120])
    expect(setup.events("subject.moved")).toHaveLength(50)
  })

  it("lets the move that committed last run, even when its event says it's older", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "initech", comments: new Set(ids) })
    await setup.emit(moved("t-big", "initech", ids))
    expect(await setup.inOrg("initech")).toEqual([100, 100])
    // A move dated two months back, such as an import's, commits after it and leaves the thread in globex.
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids, "initech"), backdated)
    await setup.deliver()
    await setup.deliver()
    expect(await setup.inOrg("globex")).toEqual([120, 120])
  })

  it("keeps a move's turn while it runs, whenever its event was dated", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids), backdated)
    // Another thread's move clears turns no move has written for 30 days, which this one's isn't.
    setup.threads.set("t-1", { orgId: "globex", comments: new Set(["c-1", "c-2"]) })
    await setup.emit(moved("t-1", "globex", ["c-1", "c-2"]))
    expect(await setup.turn("t-big")).toEqual({ toOrgId: "globex", deleted: false })
    await setup.deliver()
    await setup.deliver()
    expect(await setup.inOrg("globex")).toEqual([120, 120])
  })

  it("writes ids that fit MySQL's id columns as threads move and are deleted", async () => {
    const setup = withComments()
    // Comments' ids are ULIDs.
    const threadId = "01JFQ8Z5N3V7K2M4P6R8T0W1XY"
    const commentId = "01JFQ8Z5N3V7K2M4P6R8T0W1XZ"
    setup.threads.set(threadId, { orgId: "acme", comments: new Set([commentId]) })
    await setup.attach("comments.comment", commentId)
    setup.threads.set(threadId, { orgId: "globex", comments: new Set([commentId]) })
    await setup.emit(moved(threadId, "globex", [commentId]))
    expect(await longIds(setup.database, [attachmentModel, fileModel, moveModel])).toEqual([])
    expect(await setup.turn(threadId)).toEqual({ toOrgId: "globex", deleted: false })
    setup.threads.delete(threadId)
    const thread = { id: threadId, orgId: "globex" }
    await setup.emit({ type: "thread.deleted", data: { thread, commentIds: [commentId] } })
    expect(await longIds(setup.database, [attachmentModel, fileModel, moveModel])).toEqual([])
    expect(await setup.turn(threadId)).toEqual({ toOrgId: "", deleted: true })
  })

  it("clears turn rows nothing has written for 30 days as a move starts", async () => {
    const setup = withComments()
    const days = (count: number) => Date.now() - count * 24 * 60 * 60_000
    const remember = async (threadId: string, heldAt: number) =>
      setup.db.create({
        model: moveModel,
        data: { id: threadId, toOrgId: "acme", deleted: false, claim: threadId, heldAt: new Date(heldAt) }
      })
    await remember("t-old", days(31))
    await remember("t-recent", days(29))
    setup.threads.set("t-1", { orgId: "globex", comments: new Set(["c-1", "c-2"]) })
    await setup.emit(moved("t-1", "globex", ["c-1", "c-2"]))
    expect(await setup.turn("t-old")).toBeNull()
    expect(await setup.turn("t-recent")).toEqual({ toOrgId: "acme", deleted: false })
    expect(await setup.turn("t-1")).toEqual({ toOrgId: "globex", deleted: false })
  })

  it("runs both moves to an organization a thread moves away from and back to", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids))
    setup.threads.set("t-big", { orgId: "acme", comments: new Set(ids) })
    await setup.emit(moved("t-big", "acme", ids, "globex"))
    // The last move lists only the comments its first page takes, so only the first move's job can move the rest.
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", [...ids].sort().slice(0, 50)))
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    await setup.deliver()
    await setup.deliver()
    expect(await setup.turn("t-big")).toEqual({ toOrgId: "globex", deleted: false })
    expect(await setup.inOrg("globex")).toEqual([120, 120])
  })

  it("never lets an older move take over when its delivery is retried after a newer one", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    // The move to globex moves its first page, then its delivery fails, and is retried once its backoff passes.
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    setup.hooks.failOnce = "thread.moved"
    await setup.emit(moved("t-big", "globex", ids))
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    setup.threads.set("t-big", { orgId: "initech", comments: new Set(ids) })
    await setup.emit(moved("t-big", "initech", ids, "globex"))
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      vi.setSystemTime(Date.now() + 60_000)
      await setup.deliver()
      await setup.deliver()
      await setup.deliver()
    } finally {
      vi.useRealTimers()
    }
    expect(await setup.turn("t-big")).toEqual({ toOrgId: "initech", deleted: false })
    expect(await setup.inOrg("initech")).toEqual([120, 120])
  })

  it("stops a move to no organization when its thread is deleted", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "", comments: new Set(ids) })
    await setup.emit(moved("t-big", "", ids))
    expect(await setup.inOrg("")).toEqual([100, 100])
    expect(setup.events("subject.moved")).toHaveLength(50)
    // The deletion's first page takes the files that moved, so the move's next delivery still finds the rest.
    setup.threads.delete("t-big")
    await setup.emit({ type: "thread.deleted", data: { thread: { id: "t-big", orgId: "" }, commentIds: ids } })
    expect([await setup.count(attachmentModel), await setup.count(fileModel)]).toEqual([20, 20])
    await setup.deliver()
    await setup.deliver()
    expect([await setup.count(attachmentModel), await setup.count(fileModel)]).toEqual([0, 0])
    expect(setup.events("subject.moved")).toHaveLength(50)
    expect(await setup.turn("t-big")).toEqual({ toOrgId: "", deleted: true })
  })

  it("stops an older move for good when one of its pages runs while its thread is elsewhere", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids))
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    // The thread moves to acme, and the move to globex's next page runs before acme's event arrives, so its turn still
    // names globex and only the thread's organization stops it.
    setup.threads.set("t-big", { orgId: "acme", comments: new Set(ids) })
    await setup.deliver()
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    expect(setup.events("cleanup.continued")).toHaveLength(1)
    // It doesn't pick up again when the thread comes back: the move back takes the rest along.
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.deliver()
    expect(setup.events("cleanup.continued")).toHaveLength(1)
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    await setup.emit(moved("t-big", "globex", ids, "acme"))
    expect(await setup.inOrg("globex")).toEqual([120, 120])
  })

  it("leaves a page whose writes fail for the next run while its move holds the turn", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids))
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    // Once the next page has placed its attachments, one already in globex lands on a comment of that page, in the place
    // the page meant to use, so the page's writes fail.
    const last = [...ids].sort().at(-1) as string
    const landed = beforeTurnWrite(setup, async (db) => {
      const [first] = await db.findMany<{ id: string }>({
        model: attachmentModel,
        where: [
          { field: "orgId", value: "globex" },
          { field: "slot", value: 0 }
        ],
        limit: 1
      })
      await db.update({
        model: attachmentModel,
        where: [{ field: "id", value: first!.id }],
        update: { subjectId: last }
      })
    })
    await setup.deliver()
    expect(landed()).toBe(true)
    expect(await setup.inOrg("globex")).toEqual([100, 100])
    expect(setup.events("cleanup.continued")).toHaveLength(1)
    await setup.deliver()
    expect(setup.events("cleanup.continued")).toHaveLength(2)
    expect(await setup.inOrg("globex")).toEqual([120, 120])
  })

  it("refuses a move whose thread is deleted between reading its turn and taking it", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    const landed = beforeTurnWrite(setup, async (db) => {
      setup.threads.delete("t-big")
      const data = { id: "t-big", toOrgId: "", deleted: true, claim: "deleted", heldAt: new Date() }
      await db.create({ model: moveModel, data })
    })
    await setup.emit(moved("t-big", "globex", ids))
    expect(landed()).toBe(true)
    await deliverLater(setup)
    expect(await setup.inOrg("globex")).toEqual([0, 0])
    expect(await setup.turn("t-big")).toEqual({ toOrgId: "", deleted: true })
  })

  it("refuses a move whose thread, moved before, is deleted between reading its turn and taking it", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids))
    await setup.deliver()
    await setup.deliver()
    expect(await setup.inOrg("globex")).toEqual([120, 120])
    // The thread moves to initech, and is deleted after that move reads its turn, whose row the deletion rewrites.
    setup.threads.set("t-big", { orgId: "initech", comments: new Set(ids) })
    const landed = beforeTurnWrite(setup, async (db) => {
      setup.threads.delete("t-big")
      const update = { toOrgId: "", deleted: true, claim: "deleted" }
      await db.updateMany({ model: moveModel, where: [], update })
    })
    await setup.emit(moved("t-big", "initech", ids, "globex"))
    expect(landed()).toBe(true)
    await deliverLater(setup)
    expect(await setup.inOrg("initech")).toEqual([0, 0])
    expect(await setup.turn("t-big")).toEqual({ toOrgId: "", deleted: true })
  })

  it("refuses a move that read its thread's turn before a newer move claimed it", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
    await setup.emit(moved("t-big", "globex", ids))
    await setup.deliver()
    await setup.deliver()
    expect(await setup.inOrg("globex")).toEqual([120, 120])
    // The thread moves to initech, and before that move takes its turn, it moves back to globex, whose move claims the
    // turn and finds nothing to move.
    setup.threads.set("t-big", { orgId: "initech", comments: new Set(ids) })
    const landed = beforeTurnWrite(setup, async (db) => {
      setup.threads.set("t-big", { orgId: "globex", comments: new Set(ids) })
      await db.updateMany({ model: moveModel, where: [], update: { claim: "newer" } })
    })
    await setup.emit(moved("t-big", "initech", ids, "globex"))
    expect(landed()).toBe(true)
    await deliverLater(setup)
    expect(await setup.inOrg("initech")).toEqual([0, 0])
    expect(await setup.inOrg("globex")).toEqual([120, 120])
  })

  it("removes a page of a deleted thread's files in each delivery run", async () => {
    const setup = withComments()
    const ids = await busyThread(setup)
    setup.threads.delete("t-big")
    await setup.emit({ type: "thread.deleted", data: { thread: { id: "t-big", orgId: "acme" }, commentIds: ids } })
    expect([await setup.count(attachmentModel), await setup.count(fileModel)]).toEqual([20, 20])
    await setup.deliver()
    expect(setup.events("cleanup.continued")).toHaveLength(1)
    expect([await setup.count(attachmentModel), await setup.count(fileModel)]).toEqual([0, 0])
    await setup.deliver()
    expect(setup.events("cleanup.continued")).toHaveLength(1)
  })
})

describe("a record with the longest id", () => {
  it("gets rows whose own ids fit MySQL's id columns", async () => {
    const { api, upload, database, count } = setupApp()
    const page = { subjectType: "page", subjectId: "p".repeat(maxIdLength) } as const
    await upload("bob", page)
    await api.moveSubject({ ...page, toOrgId: "globex" })
    expect(await count(attachmentModel)).toBe(1)
    expect(await longIds(database, [attachmentModel, fileModel, "attachments.removal"])).toEqual([])
    await api.removeSubject(page)
    expect(await count("attachments.removal")).toBeGreaterThan(0)
    expect(await longIds(database, [attachmentModel, fileModel, "attachments.removal"])).toEqual([])
  })
})

describe("the types of the events' data", () => {
  it("says that dates arrive as text", () => {
    expectTypeOf<AttachmentsEventData["file.uploaded"]["file"]["createdAt"]>().toEqualTypeOf<string>()
    expectTypeOf<AttachmentsEventData["attachment.added"]["attachment"]["createdAt"]>().toEqualTypeOf<string>()
  })
})
