import { mentionToken } from "@better-apps/mentions"
import type { BetterAppsEvent } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { acmePage, expectCode, invoices, setup } from "../test/app.js"
import {
  commentModel,
  threadModel,
  type CommentThread,
  type ShownComment,
  type ShownThread,
  type ThreadPage
} from "./index.js"

const onInvoice = { subjectType: "invoice", subjectId: "inv-1" } as const
const seed = { author: { type: "system", name: "Seed" } } as const
const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 0, minutes))

describe("listThreads", () => {
  it("lists by activity or creation, newest first, a page at a time without skipping ties", async () => {
    const { api, as } = setup()
    const ids: string[] = []
    for (const minute of [1, 2, 2, 2, 3]) {
      ids.push(
        (
          await api.createThread(
            { ...onInvoice, comment: { text: `At ${minute}` } },
            { ...as("bob"), createdAt: at(minute) }
          )
        ).thread.id
      )
    }
    await api.reply({ threadId: ids[0] as string, text: "Bump" }, { ...as("bob"), createdAt: at(9) })
    const first = await api.listThreads({ ...onInvoice, limit: 2 }, as("bob"))
    expect(first.threads.map((thread) => thread.id)).toEqual([ids[0], ids[4]])
    expect(first.users).toMatchObject({ bob: { name: "Bob Babbage" } })
    const pages = [first]
    while (pages.at(-1)?.cursor) {
      pages.push(
        await api.listThreads({ ...onInvoice, limit: 2, cursor: pages.at(-1)?.cursor ?? undefined }, as("bob"))
      )
    }
    const tied = [ids[1], ids[2], ids[3]].sort().reverse()
    expect(pages.flatMap((page) => page.threads.map((thread) => thread.id))).toEqual([ids[0], ids[4], ...tied])
    const created = await api.listThreads({ ...onInvoice, sort: "createdAt", limit: 1 }, as("bob"))
    expect(created.threads[0]?.id).toBe(ids[4])
  })

  it("filters by status, anchor and indexed additional fields", async () => {
    const { api, as } = setup()
    const plain = await api.createThread(
      { ...onInvoice, comment: { text: "Plain" }, additionalFields: { priority: "high" } },
      as("bob")
    )
    const anchored = await api.createThread(
      { ...onInvoice, comment: { text: "Pinned" }, anchor: { kind: "element", value: { selector: "#total" } } },
      as("bob")
    )
    await api.resolveThread({ threadId: anchored.thread.id }, as("bob"))
    const ids = async (input: object) =>
      (await api.listThreads({ ...onInvoice, ...input }, as("bob"))).threads.map((thread) => thread.id)
    expect(await ids({ status: "open" })).toEqual([plain.thread.id])
    expect(await ids({ anchorKind: "element" })).toEqual([anchored.thread.id])
    expect(await ids({ hasAnchor: true })).toEqual([anchored.thread.id])
    expect(await ids({ hasAnchor: false })).toEqual([plain.thread.id])
    expect(await ids({ additionalFields: { priority: "high" } })).toEqual([plain.thread.id])
    await expectCode(api.listThreads({ ...onInvoice, additionalFields: { label: "x" } }, as("bob")), "INVALID_INPUT")
    const { cursor } = await api.listThreads({ ...onInvoice, limit: 1, sort: "createdAt" }, as("bob"))
    // A place in one order means nothing in another.
    for (const refused of ["nope", cursor ?? ""]) {
      await expectCode(api.listThreads({ ...onInvoice, cursor: refused }, as("bob")), "INVALID_INPUT")
    }
  })

  it("refuses other organizations and asks signed-out readers to sign in", async () => {
    const { api, as, send } = setup()
    await expectCode(api.listThreads(onInvoice, as("gus")), "NOT_FOUND")
    expect((await send("GET", "/threads?subjectType=invoice&subjectId=inv-1")).status).toBe(401)
    expect((await api.listThreads(onInvoice)).threads).toEqual([])
  })
})

describe("listThreads with the app's own columns", () => {
  const dueAt = "2027-01-05T09:00:00.000Z"
  const withColumns = () =>
    setup({
      additionalFields: {
        thread: {
          dueAt: { type: "date", required: false, index: true },
          size: { type: "number", required: false, index: true }
        }
      }
    } as never)

  it("filters by a moment as an answer has it", async () => {
    const { api, as, send } = withColumns()
    const additionalFields = { dueAt } as never
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Due" }, additionalFields }, as("bob"))
    await api.createThread({ ...onInvoice, comment: { text: "Never due" } }, as("bob"))
    const found = async (value: unknown) => {
      const filter = encodeURIComponent(JSON.stringify({ dueAt: value }))
      const response = await send(
        "GET",
        `/threads?subjectType=invoice&subjectId=inv-1&additionalFields=${filter}`,
        undefined,
        "bob"
      )
      return { status: response.status, ids: ((await response.json()) as ThreadPage).threads?.map(({ id }) => id) }
    }
    expect(await found(dueAt)).toEqual({ status: 200, ids: [thread.id] })
    expect(await found("2027-01-05T10:00:00+01:00")).toEqual({ status: 200, ids: [thread.id] })
    expect((await found(null)).ids).toHaveLength(1)
    expect((await found("March 5")).status).toBe(400)
  })

  it("refuses a value that doesn't fit its column", async () => {
    const { api, as } = withColumns()
    const filtered = api.listThreads({ ...onInvoice, additionalFields: { size: "5" } }, as("bob"))
    expect((await expectCode(filtered, "INVALID_INPUT")).message).toBe('The "size" field isn\'t valid.')
  })
})

describe("getThread and listComments", () => {
  it("return comments oldest first, a page at a time, with the users they name", async () => {
    const { api, as } = setup()
    const { thread } = await api.createThread(
      { ...onInvoice, comment: { text: "One" } },
      { ...as("bob"), createdAt: at(1) }
    )
    await api.reply({ threadId: thread.id, text: `Two ${mentionToken("sam")}` }, { ...as("ada"), createdAt: at(2) })
    await api.reply({ threadId: thread.id, text: "Three" }, { ...as("bob"), createdAt: at(3) })
    const first = await api.listComments({ threadId: thread.id, limit: 2 }, as("bob"))
    expect(first.comments.map((comment) => comment.text)).toEqual(["One", `Two ${mentionToken("sam")}`])
    expect(Object.keys(first.users).sort()).toEqual(["ada", "bob", "sam"])
    const second = await api.listComments(
      { threadId: thread.id, limit: 2, cursor: first.cursor ?? undefined },
      as("bob")
    )
    expect(second.comments.map((comment) => comment.text)).toEqual(["Three"])
    expect(second.cursor).toBeNull()
    const whole = await api.getThread({ threadId: thread.id }, as("bob"))
    expect(whole.thread.id).toBe(thread.id)
    expect(whole.comments).toEqual([...first.comments, ...second.comments])
    expect(whole.cursor).toBeNull()
    expect(whole.viewer).toEqual(first.viewer)
    await expectCode(api.getThread({ threadId: "missing" }, as("bob")), "NOT_FOUND")
    await expectCode(api.listComments({ threadId: "missing" }, as("bob")), "NOT_FOUND")
    await expectCode(api.listComments({ threadId: thread.id, cursor: "nope" }, as("bob")), "INVALID_INPUT")
  })

  it("give signed-out readers of public subjects text with names, and no user ids", async () => {
    const { api, as, send } = setup()
    const onPage = { subjectType: "page", subjectId: "/pricing" } as const
    const { thread } = await api.createThread(
      { ...onPage, comment: { text: `Typo here, ${mentionToken("ada")}` } },
      as("bob")
    )
    await api.createThread(
      { ...onPage, comment: { text: "Bot note" } },
      { author: { type: "system", name: "Checker" } }
    )
    const response = await send("GET", `/threads/${thread.id}`)
    expect(response.status).toBe(200)
    const read = (await response.json()) as { thread: ShownThread; comments: ShownComment[]; users: object }
    expect(read.thread.createdBy).toBeNull()
    expect(read.users).toEqual({})
    expect(read.comments[0]).toMatchObject({
      authorId: null,
      authorName: "Bob Babbage",
      text: "Typo here, @Ada Lovelace",
      body: null
    })
    const list = (await (await send("GET", "/threads?subjectType=page&subjectId=%2Fpricing")).json()) as {
      threads: ShownThread[]
    }
    expect(list.threads.map((entry) => entry.createdBy)).toEqual([null, null])
    expect((await send("POST", "/threads", { ...onPage, comment: { text: "Hi" } })).status).toBe(401)
  })
})

describe("getComment", () => {
  it("returns one comment to whoever can see its thread, with the users it names", async () => {
    const { api, as } = setup()
    const { thread } = await api.createThread(
      { ...onInvoice, visibility: "staff", comment: { text: "Margins" } },
      as("sam")
    )
    const { comment } = await api.reply({ threadId: thread.id, text: `See ${mentionToken("sam")}` }, as("ada"))
    const read = await api.getComment({ commentId: comment.id }, as("ada"))
    expect(read.comment).toEqual(comment)
    expect(Object.keys(read.users).sort()).toEqual(["ada", "sam"])
    expect(read.viewer).toEqual({ author: { type: "user", userId: "ada" }, canComment: true, canModerate: true })
    // One they can't see looks the same as one that isn't there.
    const hidden = await expectCode(api.getComment({ commentId: comment.id }, as("bob")), "NOT_FOUND")
    const gone = await expectCode(api.getComment({ commentId: "missing" }, as("bob")), "NOT_FOUND")
    expect(hidden.message).toBe(gone.message)
  })
})

describe("countThreads", () => {
  it("counts open and total threads per subject in the visibilities the caller can see", async () => {
    const { api, as, send } = setup()
    await api.createThread({ ...onInvoice, comment: { text: "a" } }, as("bob"))
    const resolved = await api.createThread({ ...onInvoice, comment: { text: "b" } }, as("bob"))
    await api.resolveThread({ threadId: resolved.thread.id }, as("bob"))
    await api.createThread({ ...onInvoice, visibility: "staff", comment: { text: "c" } }, as("sam"))
    await api.createThread({ subjectType: "invoice", subjectId: "inv-2", comment: { text: "d" } }, as("bob"))
    await api.createThread({ subjectType: "invoice", subjectId: "inv-globex", comment: { text: "e" } }, as("gus"))
    const subjectIds = ["inv-1", "inv-2", "inv-locked", "inv-globex", "inv-1"]
    expect(await api.countThreads({ subjectType: "invoice", subjectIds }, as("bob"))).toEqual({
      counts: {
        "inv-1": { open: 1, total: 2 },
        "inv-2": { open: 1, total: 1 },
        "inv-locked": { open: 0, total: 0 },
        "inv-globex": null
      }
    })
    expect(await api.countThreads({ subjectType: "invoice", subjectIds }, as("sam"))).toMatchObject({
      counts: { "inv-1": { open: 2, total: 3 } }
    })
    expect(await api.countThreads({ subjectType: "invoice", subjectIds: ["inv-1", "inv-globex"] })).toEqual({
      counts: { "inv-1": { open: 2, total: 3 }, "inv-globex": { open: 1, total: 1 } }
    })
    expect(await api.countThreads({ subjectType: "invoice", subjectIds: ["inv-globex"] }, as("bob"))).toEqual({
      counts: { "inv-globex": null }
    })
    const address = "/thread-counts?subjectType=invoice&subjectIds=inv-1&subjectIds=inv-globex"
    expect(await (await send("GET", address)).json()).toEqual({ counts: { "inv-1": null, "inv-globex": null } })
    const asBob = await send("GET", address, undefined, "bob")
    expect(await asBob.json()).toEqual({ counts: { "inv-1": { open: 1, total: 2 }, "inv-globex": null } })
    const page = await send("GET", "/thread-counts?subjectType=page&subjectIds=%2Fhome")
    expect(await page.json()).toEqual({ counts: { "/home": { open: 0, total: 0 } } })
  })
})

describe("suggestMentions", () => {
  it("suggests users who can view the thread, or the record before it has one", async () => {
    const { api, as } = setup()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("bob"))
    const names = ({ users }: { users: { id: string }[] }) => users.map((user) => user.id).sort()
    expect(names(await api.suggestMentions({ threadId: thread.id, query: "" }, as("bob")))).toEqual([
      "ada",
      "bob",
      "sam"
    ])
    expect(names(await api.suggestMentionsForNewThread({ ...onInvoice, query: "ada" }, as("bob")))).toEqual(["ada"])
    const staff = await api.createThread({ ...onInvoice, visibility: "staff", comment: { text: "Hi" } }, as("sam"))
    expect(names(await api.suggestMentions({ threadId: staff.thread.id, query: "" }, as("sam")))).toEqual([
      "ada",
      "sam"
    ])
    await expectCode(
      api.suggestMentionsForNewThread({ subjectType: "invoice", subjectId: "inv-locked", query: "" }, as("bob")),
      "FORBIDDEN"
    )
  })
})

describe("a public record of another organization", () => {
  it("gives someone's role in their own organization no say, and hides who works there", async () => {
    const isAdmin = ({ actor }: { actor: { roles: readonly string[] } }) => actor.roles.includes("admin")
    const { api, as, app } = setup({
      subjects: { page: { canComment: () => true, canModerate: isAdmin, visibility: { staff: isAdmin } } }
    })
    const { thread } = await api.createThread({ ...acmePage, comment: { text: "Welcome" } }, as("bob"))
    const staff = await api.createThread(
      { ...acmePage, visibility: "staff", comment: { text: "Hide this soon" } },
      as("ada")
    )
    // Gus is an admin too, at Globex.
    const seen = await api.listThreads(acmePage, as("gus"))
    expect(seen.threads.map(({ id }) => id)).toEqual([thread.id])
    expect(seen.viewer).toMatchObject({ canComment: true, canModerate: false })
    await expectCode(api.getThread({ threadId: staff.thread.id }, as("gus")), "NOT_FOUND")
    await expectCode(
      api.createThread({ ...acmePage, visibility: "staff", comment: { text: "Hi" } }, as("gus")),
      "NOT_FOUND"
    )
    const subject = { subjectType: "comments.thread", subjectId: staff.thread.id }
    expect(await app.subjects.canView(as("gus").actor, subject)).toBe(false)
    expect(await app.subjects.canView(as("ada").actor, subject)).toBe(true)
    const { subjectType, subjectId } = acmePage
    const counted = async (user: "ada" | "gus") =>
      (await api.countThreads({ subjectType, subjectIds: [subjectId] }, as(user))).counts[subjectId]?.total
    expect([await counted("gus"), await counted("ada")]).toEqual([1, 2])
    await expectCode(api.deleteThread({ threadId: thread.id }, as("gus")), "FORBIDDEN")
    await expectCode(api.suggestMentions({ threadId: thread.id, query: "a" }, as("gus")), "FORBIDDEN")
    await expectCode(api.suggestMentionsForNewThread({ ...acmePage, query: "a" }, as("gus")), "FORBIDDEN")
    expect((await api.suggestMentions({ threadId: thread.id, query: "bob" }, as("ada"))).users).toHaveLength(1)
  })
})

describe("a record outside organizations", () => {
  it("has `null` as its organization in every answer and live event, and the stored value in events", async () => {
    const { api, as, events, identity } = setup()
    const onPage = { subjectType: "page", subjectId: "/home" } as const
    const { thread, comment } = await api.createThread({ ...onPage, comment: { text: "Hi" } }, as("bob"))
    const answered = await api.reply({ threadId: thread.id, text: "Yes" }, as("ada"))
    const threadId = thread.id
    const read = await api.getThread({ threadId }, as("bob"))
    const shown: { orgId: string | null }[] = [
      thread,
      comment,
      answered.thread,
      answered.comment,
      read.thread,
      ...read.comments,
      ...(await api.listThreads(onPage, as("bob"))).threads,
      ...(await api.listComments({ threadId }, as("bob"))).comments,
      (await api.getComment({ commentId: comment.id }, as("bob"))).comment,
      (await api.editComment({ commentId: comment.id, text: "Hi!" }, as("bob"))).comment,
      (await api.resolveThread({ threadId }, as("bob"))).thread,
      (await api.deleteComment({ commentId: comment.id }, as("bob"))).comment
    ]
    expect(shown.map(({ orgId }) => orgId)).toEqual(shown.map(() => null))
    const created = events("comment.created")[0] as BetterAppsEvent
    expect(created.data).toMatchObject({ orgId: "", thread: { orgId: "" }, comment: { orgId: "" } })
    expect(await api.toClientEvent({ event: created, viewer: identity.actor("bob") })).toMatchObject({
      thread: { orgId: null },
      comment: { orgId: null }
    })
    // A thread from an answer works for the server's own checks too.
    expect(await api.canViewThread({ actor: null, thread: read.thread })).toBe(true)
  })
})

describe("canViewThread", () => {
  it("applies the one rule other features use for recipients", async () => {
    const { api, as, identity } = setup()
    const { thread } = await api.createThread({ ...onInvoice, visibility: "staff", comment: { text: "Hi" } }, as("sam"))
    const page = await api.createThread({ subjectType: "page", subjectId: "/home", comment: { text: "Hi" } }, as("bob"))
    expect(await api.canViewThread({ actor: identity.actor("ada"), threadId: thread.id })).toBe(true)
    expect(await api.canViewThread({ actor: identity.actor("bob"), thread })).toBe(false)
    expect(await api.canViewThread({ actor: identity.actor("gus"), threadId: thread.id })).toBe(false)
    expect(await api.canViewThread({ actor: null, threadId: thread.id })).toBe(false)
    expect(await api.canViewThread({ actor: null, threadId: page.thread.id })).toBe(true)
    expect(await api.canViewThread({ actor: null, threadId: "missing" })).toBe(false)
    expect(await api.canViewThread({ actor: null, thread: { ...thread, subjectType: "gone" } })).toBe(false)
  })
})

describe("toClientEvent", () => {
  it("passes events to viewers who can see the thread, without previous bodies", async () => {
    const { api, as, identity, events } = setup()
    const { thread, comment } = await api.createThread(
      { ...onInvoice, comment: { text: `Hi ${mentionToken("ada")}` } },
      as("bob")
    )
    await api.editComment({ commentId: comment.id, text: "Edited" }, as("bob"))
    const forViewer = async (event: BetterAppsEvent | undefined, viewer: "ada" | "bob" | "gus" | null) =>
      api.toClientEvent({ event: event as BetterAppsEvent, viewer: viewer ? identity.actor(viewer) : null })
    const edited = await forViewer(events("comment.edited")[0], "ada")
    expect(edited).toEqual({
      id: events("comment.edited")[0]?.id,
      type: "comment.edited",
      thread: expect.objectContaining({ id: thread.id }),
      comment: expect.objectContaining({ text: "Edited" })
    })
    expect(edited).not.toHaveProperty("previousBody")
    expect(await forViewer(events("comment.created")[0], "gus")).toBeNull()
    expect(await forViewer(events("comment.created")[0], null)).toBeNull()
    expect(await forViewer(events("comment.mentioned")[0], "ada")).toMatchObject({ type: "comment.mentioned" })
    expect(await forViewer(events("comment.mentioned")[0], "bob")).toBeNull()
    await api.resolveThread({ threadId: thread.id }, as("bob"))
    expect(await forViewer(events("thread.resolved")[0], "bob")).toEqual({
      id: events("thread.resolved")[0]?.id,
      type: "thread.resolved",
      thread: expect.objectContaining({ status: "resolved" })
    })
    await api.removeUser({ userId: "nobody" })
    expect(await forViewer(events("user.removed")[0], "ada")).toBeNull()
    const other = { ...(events("comment.created")[0] as BetterAppsEvent), feature: "reactions" }
    expect(await forViewer(other, "ada")).toBeNull()
    const unknown = events("comment.created")[0] as BetterAppsEvent<{ thread: CommentThread }>
    expect(
      await forViewer({ ...unknown, data: { ...unknown.data, thread: { ...thread, subjectType: "gone" } } }, "ada")
    ).toBeNull()
  })

  it("gives signed-out viewers of public subjects the public shape", async () => {
    const { api, as, events } = setup()
    await api.createThread(
      { subjectType: "page", subjectId: "/home", comment: { text: `Hi ${mentionToken("ada")}` } },
      as("bob")
    )
    const event = await api.toClientEvent({ event: events("comment.created")[0] as BetterAppsEvent, viewer: null })
    expect(event).toMatchObject({
      thread: { createdBy: null },
      comment: { authorId: null, authorName: "Bob Babbage", text: "Hi @Ada Lovelace", body: null }
    })
  })
})

describe("upkeep", () => {
  it("removes a record's threads in steps, then reports the record removed", async () => {
    const { app, api, as, events } = setup()
    for (let index = 0; index < 51; index += 1) {
      await api.createThread({ subjectType: "invoice", subjectId: "inv-2", comment: { text: `#${index}` } }, seed)
    }
    await api.createThread({ ...onInvoice, comment: { text: "Stays" } }, as("bob"))
    expect(await api.removeSubject({ subjectType: "invoice", subjectId: "inv-2" })).toEqual({ done: false })
    expect(events("subject.removed")).toHaveLength(0)
    expect(events("thread.deleted")).toHaveLength(50)
    expect(events("thread.deleted")[0]?.data).toMatchObject({ subjectId: "inv-2", commentIds: [expect.any(String)] })
    expect(await api.removeSubject({ subjectType: "invoice", subjectId: "inv-2" })).toEqual({ done: true })
    expect(events("subject.removed")[0]?.data).toEqual({ subjectType: "invoice", subjectId: "inv-2" })
    expect(await app.db.count({ model: threadModel })).toBe(1)
    expect(await app.db.count({ model: commentModel })).toBe(1)
    expect(await api.removeSubject({ subjectType: "invoice", subjectId: "inv-2" })).toEqual({ done: true })
  })

  it("moves a record's threads and comments to another organization", async () => {
    const { app, api, as, events } = setup()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Moving" } }, as("bob"))
    expect(await api.moveSubject({ ...onInvoice, toOrgId: "globex" })).toEqual({ done: true })
    expect(events("subject.moved")[0]?.data).toEqual({ ...onInvoice, toOrgId: "globex" })
    expect(events("thread.moved")[0]?.data).toMatchObject({
      orgId: "globex",
      fromOrgId: "acme",
      thread: { id: thread.id, orgId: "globex" },
      commentIds: [expect.any(String)]
    })
    const rows = await Promise.all(
      [commentModel, threadModel].map(async (model) => app.db.findMany({ model, select: ["orgId"] }))
    )
    expect(new Set(rows.flat().map(({ orgId }) => orgId))).toEqual(new Set(["globex"]))
    // Until the app moves its own record, the thread is out of everyone's sight.
    await expectCode(api.getThread({ threadId: thread.id }, as("bob")), "NOT_FOUND")
    invoices.set("inv-1", { orgId: "globex" })
    try {
      expect((await api.getThread({ threadId: thread.id }, as("gus"))).comments).toHaveLength(1)
    } finally {
      invoices.set("inv-1", { orgId: "acme" })
    }
    expect(await api.moveSubject({ ...onInvoice, toOrgId: null })).toEqual({ done: true })
  })

  it("clears a removed user's comments, keeping the threads' shape", async () => {
    const { api, as, events } = setup()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "By Bob" } }, as("bob"))
    await api.reply({ threadId: thread.id, text: "By Ada" }, as("ada"))
    expect(await api.removeUser({ userId: "bob" })).toEqual({ done: true })
    const { comments, thread: after } = await api.getThread({ threadId: thread.id }, as("ada"))
    expect(comments.map(({ text, body }) => [text, body])).toEqual([
      ["", null],
      ["By Ada", null]
    ])
    expect(after.commentCount).toBe(2)
    expect(events("user.removed")[0]?.data).toEqual({ userId: "bob" })
  })

  it("recounts threads changed outside comments", async () => {
    const { app, api, as } = setup()
    const { thread } = await api.createThread(
      { ...onInvoice, comment: { text: "One" } },
      { ...as("bob"), createdAt: at(1) }
    )
    const second = await api.reply({ threadId: thread.id, text: "Two" }, { ...as("bob"), createdAt: at(5) })
    await api.deleteComment({ commentId: second.comment.id }, as("bob"))
    await app.db.updateMany({ model: threadModel, where: [], update: { commentCount: 9, lastActivityAt: at(0) } })
    expect(await api.recountThreads({ threadIds: [thread.id] })).toEqual({ done: true, cursor: null })
    expect((await api.getThread({ threadId: thread.id }, as("bob"))).thread).toMatchObject({
      commentCount: 1,
      lastActivityAt: at(5)
    })
    await app.db.updateMany({ model: threadModel, where: [], update: { commentCount: 9 } })
    expect(await api.recountThreads(onInvoice)).toEqual({ done: true, cursor: null })
    expect((await api.getThread({ threadId: thread.id }, as("bob"))).thread.commentCount).toBe(1)
    expect(await api.recountThreads({ subjectType: "invoice", subjectId: "inv-2" })).toEqual({
      done: true,
      cursor: null
    })
  })

  it("is only reachable from server code", async () => {
    const { send } = setup()
    expect((await send("POST", "/removeSubject", onInvoice, "ada")).status).toBe(404)
    expect((await send("POST", "/canViewThread", { actor: null, threadId: "x" }, "ada")).status).toBe(404)
  })
})
