import { mentionToken } from "@better-apps/mentions"
import { describe, expect, it, vi } from "vite-plus/test"
import { expectCode, setup } from "../test/app.js"
import { commentModel, defineFormat, textFormat, ulid, type CommentThread } from "./index.js"

const onInvoice = { subjectType: "invoice", subjectId: "inv-1" } as const

describe("createThread", () => {
  it("writes the thread and its first comment in one batch, with events", async () => {
    const { api, as, events, database } = setup()
    const { thread, comment, droppedMentions } = await api.createThread(
      { ...onInvoice, comment: { body: "  Is this total right?\r\n" } },
      as("bob")
    )
    expect(thread).toMatchObject({
      orgId: "acme",
      subjectType: "invoice",
      subjectId: "inv-1",
      visibility: "default",
      anchor: null,
      status: "open",
      createdBy: "bob",
      commentCount: 1,
      metadata: null,
      priority: null
    })
    expect(thread.lastActivityAt).toEqual(thread.createdAt)
    expect(comment).toMatchObject({
      threadId: thread.id,
      orgId: "acme",
      authorType: "user",
      authorId: "bob",
      authorName: null,
      format: "text",
      body: "Is this total right?",
      bodyText: "Is this total right?",
      deletedAt: null
    })
    expect(droppedMentions).toEqual([])
    expect(events().map((event) => event.type)).toEqual(["thread.created", "comment.created"])
    expect(events("thread.created")[0]?.data).toEqual({
      subjectType: "invoice",
      subjectId: "inv-1",
      orgId: "acme",
      thread: expect.objectContaining({ id: thread.id }),
      comment: expect.objectContaining({ id: comment.id })
    })
    const rows = database.sqlite.prepare('SELECT "subjectId", "commentCount" FROM "commentThread"').all()
    expect(rows).toEqual([{ subjectId: "inv-1", commentCount: 1 }])
  })

  it("returns what the first attempt wrote when a retry repeats the ids", async () => {
    const { api, as, events } = setup()
    const id = ulid()
    const commentId = ulid()
    const first = await api.createThread({ ...onInvoice, id, comment: { id: commentId, body: "Hi" } }, as("bob"))
    const again = await api.createThread({ ...onInvoice, id, comment: { id: commentId, body: "Hi" } }, as("bob"))
    expect(again.thread).toEqual(first.thread)
    expect(again.comment).toEqual(first.comment)
    expect(events("thread.created")).toHaveLength(1)

    await expectCode(
      api.createThread({ ...onInvoice, id, comment: { id: commentId, body: "Changed" } }, as("bob")),
      "CONFLICT"
    )
    await expectCode(
      api.createThread({ ...onInvoice, id, comment: { id: commentId, body: "Hi" } }, as("ada")),
      "INVALID_INPUT"
    )
    await expectCode(
      api.createThread(
        { subjectType: "invoice", subjectId: "inv-2", id, comment: { id: commentId, body: "Hi" } },
        as("bob")
      ),
      "INVALID_INPUT"
    )
    await expectCode(
      api.createThread({ ...onInvoice, id: ulid(), comment: { id: commentId, body: "Hi" } }, as("bob")),
      "INVALID_INPUT"
    )
  })

  it("refuses malformed ids, unknown subject types and visibilities, and empty bodies", async () => {
    const { send, api, as } = setup()
    const response = await send("POST", "/threads", { ...onInvoice, id: "not-a-ulid", comment: { body: "Hi" } }, "bob")
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } })
    await expectCode(
      api.createThread({ subjectType: "order", subjectId: "o1", comment: { body: "Hi" } } as never, as("bob")),
      "INVALID_INPUT"
    )
    await expectCode(api.createThread({ ...onInvoice, visibility: "secret" } as never, as("bob")), "INVALID_INPUT")
    await expectCode(api.createThread({ ...onInvoice, comment: { body: " " } }, as("bob")), "INVALID_INPUT")
    await expectCode(
      api.createThread({ ...onInvoice, comment: { format: "markdown", body: "x" } } as never, as("bob")),
      "INVALID_INPUT"
    )
  })

  it("checks anchors, metadata and additional fields", async () => {
    const { api, as, send } = setup()
    const anchored = await api.createThread(
      {
        ...onInvoice,
        comment: { body: "This line" },
        anchor: { kind: "element", value: { selector: "[data-line='3']" }, version: "rev-7" },
        additionalFields: { priority: "high" }
      },
      as("bob")
    )
    expect(anchored.thread).toMatchObject({
      anchor: { kind: "element", value: { selector: "[data-line='3']" }, version: "rev-7" },
      priority: "high"
    })
    await expectCode(
      api.createThread(
        { ...onInvoice, comment: { body: "x" }, anchor: { kind: "element", value: { selector: ".total" } } },
        as("bob")
      ),
      "INVALID_INPUT"
    )
    await expectCode(
      api.createThread(
        { ...onInvoice, comment: { body: "x" }, anchor: { kind: "region", value: {} } } as never,
        as("bob")
      ),
      "INVALID_INPUT"
    )
    await expectCode(
      api.createThread(
        { ...onInvoice, comment: { body: "x" }, additionalFields: { priority: "urgent" } } as never,
        as("bob")
      ),
      "INVALID_INPUT"
    )
    await expectCode(
      api.createThread(
        { ...onInvoice, comment: { body: "x" }, additionalFields: { colour: "red" } } as never,
        as("bob")
      ),
      "INVALID_INPUT"
    )
    const refused = await send("POST", "/threads", { ...onInvoice, comment: { body: "x" }, metadata: { a: 1 } }, "bob")
    expect(refused.status).toBe(403)
    const big = await api.createThread(
      { ...onInvoice, comment: { body: "x" }, metadata: { note: "from server" } },
      as("bob")
    )
    expect(big.thread.metadata).toEqual({ note: "from server" })
    await expectCode(
      api.createThread({ ...onInvoice, comment: { body: "x" }, metadata: { note: "x".repeat(5000) } }, as("bob")),
      "INVALID_INPUT"
    )
    await expectCode(
      api.createThread({ ...onInvoice, comment: { body: "x".repeat(17 * 1024) } }, as("bob")),
      "INVALID_INPUT"
    )
  })

  it("lets server code write as an external or system author, at the original time, silently", async () => {
    const { api, events } = setup()
    const createdAt = new Date("2025-02-03T04:05:06.000Z")
    const { thread, comment } = await api.createThread(
      { ...onInvoice, comment: { body: "Paid by bank transfer", additionalFields: { source: "email" } } },
      { author: { type: "external", name: "Grace Hopper", id: "grace@example.test" }, createdAt, silent: true }
    )
    expect(thread).toMatchObject({ createdBy: "grace@example.test", createdAt, lastActivityAt: createdAt })
    expect(comment).toMatchObject({
      authorType: "external",
      authorId: "grace@example.test",
      authorName: "Grace Hopper",
      createdAt,
      source: "email"
    })
    expect(events("comment.created")[0]).toMatchObject({ silent: true, author: { type: "external" } })
    const bot = await api.createThread(
      { ...onInvoice, comment: { body: "Reminder sent" } },
      { author: { type: "system", name: "Billing bot" } }
    )
    expect(bot.comment).toMatchObject({ authorType: "system", authorId: null, authorName: "Billing bot" })
  })
})

describe("access", () => {
  it("hides other organizations' threads and refuses signed-out writes", async () => {
    const { api, as, send } = setup()
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Hi" } }, as("bob"))
    await expectCode(api.getThread({ threadId: thread.id }, as("gus")), "NOT_FOUND")
    await expectCode(api.reply({ threadId: thread.id, body: "Hi" }, as("gus")), "NOT_FOUND")
    await expectCode(api.createThread({ ...onInvoice, comment: { body: "Hi" } }, as("gus")), "NOT_FOUND")
    const signedOut = await send("POST", `/threads/${thread.id}/comments`, { body: "Hi" })
    expect(signedOut.status).toBe(401)
    expect(await signedOut.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } })
    const read = await send("GET", `/threads/${thread.id}`)
    expect(read.status).toBe(401)
  })

  it("refuses `actor: null` like a signed-out visitor, and trusts a call that names no one", async () => {
    const { api, as } = setup()
    const staff = await api.createThread(
      { ...onInvoice, visibility: "staff", comment: { body: "Internal note" } },
      as("sam")
    )
    const threadId = staff.thread.id
    const signedOut = { actor: null }
    await expectCode(api.getThread({ threadId }, signedOut), "UNAUTHENTICATED")
    await expectCode(api.listThreads(onInvoice, signedOut), "UNAUTHENTICATED")
    expect(await api.countThreads({ subjectType: "invoice", subjectIds: ["inv-1"] }, signedOut)).toEqual({
      counts: { "inv-1": null }
    })
    // An author says who wrote something, so it opens nothing for a visitor.
    const author = { type: "system", name: "Importer" } as const
    const visitor = { actor: null, author }
    await expectCode(api.createThread({ ...onInvoice, comment: { body: "Hi" } }, visitor), "UNAUTHENTICATED")
    await expectCode(api.reply({ threadId, body: "Hi" }, visitor), "UNAUTHENTICATED")
    await expectCode(api.editComment({ commentId: staff.comment.id, body: "Changed" }, visitor), "UNAUTHENTICATED")
    await expectCode(api.deleteThread({ threadId }, visitor), "UNAUTHENTICATED")

    await api.reply({ threadId, body: "Imported" }, { author })
    expect((await api.getThread({ threadId })).comments.map((comment) => comment.bodyText)).toEqual([
      "Internal note",
      "Imported"
    ])
  })

  it("lets viewers who can't comment read but not write, such as on a locked invoice", async () => {
    const { api, as } = setup()
    const { thread } = await api.createThread(
      { subjectType: "invoice", subjectId: "inv-locked", comment: { body: "Before the lock" } },
      { author: { type: "system", name: "Seed" } }
    )
    expect((await api.getThread({ threadId: thread.id }, as("bob"))).comments).toHaveLength(1)
    await expectCode(api.reply({ threadId: thread.id, body: "Hi" }, as("bob")), "FORBIDDEN")
    await expectCode(
      api.createThread({ subjectType: "invoice", subjectId: "inv-locked", comment: { body: "Hi" } }, as("bob")),
      "FORBIDDEN"
    )
    await expectCode(api.resolveThread({ threadId: thread.id }, as("bob")), "FORBIDDEN")
  })

  it("keeps staff threads from users who can't see them, everywhere", async () => {
    const { api, as } = setup()
    const staff = await api.createThread(
      { ...onInvoice, visibility: "staff", comment: { body: "Internal note" } },
      as("sam")
    )
    await api.createThread({ ...onInvoice, comment: { body: "Public note" } }, as("bob"))
    await expectCode(api.getThread({ threadId: staff.thread.id }, as("bob")), "NOT_FOUND")
    await expectCode(
      api.createThread({ ...onInvoice, visibility: "staff", comment: { body: "x" } }, as("bob")),
      "NOT_FOUND"
    )
    expect((await api.listThreads(onInvoice, as("bob"))).threads).toHaveLength(1)
    expect((await api.listThreads(onInvoice, as("ada"))).threads).toHaveLength(2)
    expect(await api.countThreads({ subjectType: "invoice", subjectIds: ["inv-1"] }, as("bob"))).toEqual({
      counts: { "inv-1": { open: 1, total: 1 } }
    })
  })

  it("needs getOrgId when the identity reports organizations", async () => {
    const { api, as } = setup({}, { invoice: { canView: () => true } })
    await expect(api.createThread({ ...onInvoice, comment: { body: "Hi" } }, as("bob"))).rejects.toThrow(
      'The "invoice" subject type needs getOrgId, because the identity adapter reports organizations.'
    )
  })
})

describe("reply", () => {
  it("adds a comment, counts it and moves the thread's activity forward", async () => {
    const { api, as, events } = setup()
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "First" } }, as("bob"))
    const later = new Date(thread.createdAt.getTime() + 60_000)
    const { comment, thread: updated } = await api.reply(
      { threadId: thread.id, body: "Second" },
      { ...as("ada"), createdAt: later }
    )
    expect(comment).toMatchObject({ threadId: thread.id, authorId: "ada", body: "Second", createdAt: later })
    expect(updated).toMatchObject({ commentCount: 2, lastActivityAt: later })
    const earlier = new Date(thread.createdAt.getTime() - 60_000)
    const imported = await api.reply({ threadId: thread.id, body: "Imported" }, { ...as("ada"), createdAt: earlier })
    expect(imported.thread).toMatchObject({ commentCount: 3, lastActivityAt: later })
    expect(events("comment.created")).toHaveLength(3)
  })

  it("returns the first attempt's comment on a retry and refuses reused ids", async () => {
    const { api, as } = setup()
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "First" } }, as("bob"))
    const id = ulid()
    const first = await api.reply({ id, threadId: thread.id, body: "Again" }, as("bob"))
    const again = await api.reply({ id, threadId: thread.id, body: "Again" }, as("bob"))
    expect(again.comment).toEqual(first.comment)
    expect(again.thread.commentCount).toBe(2)
    await expectCode(api.reply({ id, threadId: thread.id, body: "Different" }, as("bob")), "CONFLICT")
    await expectCode(api.reply({ id, threadId: thread.id, body: "Again" }, as("ada")), "INVALID_INPUT")
  })

  it("reopens a resolved thread, through the reopen hook", async () => {
    let allowReopen = true
    const { api, as, events } = setup({
      hooks: {
        before: {
          reopenThread: ({ input }) => {
            if (!allowReopen) {
              throw new Error("Closed for good")
            }
            return input
          }
        }
      }
    })
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "First" } }, as("bob"))
    await api.resolveThread({ threadId: thread.id }, as("bob"))
    const { thread: reopened } = await api.reply({ threadId: thread.id, body: "Not done" }, as("ada"))
    expect(reopened).toMatchObject({ status: "open", resolvedAt: null, resolvedBy: null })
    expect(events("thread.reopened")).toHaveLength(1)
    await api.resolveThread({ threadId: thread.id }, as("bob"))
    allowReopen = false
    await expectCode(api.reply({ threadId: thread.id, body: "Again" }, as("ada")), "REJECTED_BY_HOOK")
    expect((await api.getThread({ threadId: thread.id }, as("bob"))).thread.status).toBe("resolved")
  })
})

describe("mentions", () => {
  it("notifies mentioned users who can view the thread, and tells only moderators who was dropped", async () => {
    const { api, as, events } = setup()
    const body = `${mentionToken("ada")} ${mentionToken("gus")} ${mentionToken("bob")} ${mentionToken("nobody")}`
    const byBob = await api.createThread({ ...onInvoice, comment: { body } }, as("bob"))
    expect(events("comment.mentioned").map((event) => (event.data as { userId: string }).userId)).toEqual(["ada"])
    expect(byBob.droppedMentions).toEqual([])
    const byAda = await api.reply({ threadId: byBob.thread.id, body }, as("ada"))
    expect(byAda.droppedMentions).toEqual(["gus", "nobody"])
  })

  it("checks staff threads' visibility for mentions, and caps them at 20", async () => {
    const { api, as, events } = setup()
    await api.createThread(
      { ...onInvoice, visibility: "staff", comment: { body: `${mentionToken("bob")} ${mentionToken("ada")}` } },
      as("sam")
    )
    expect(events("comment.mentioned").map((event) => (event.data as { userId: string }).userId)).toEqual(["ada"])
    const many = Array.from({ length: 21 }, (_, index) => mentionToken(`user-${index}`)).join(" ")
    await expectCode(api.createThread({ ...onInvoice, comment: { body: many } }, as("bob")), "INVALID_INPUT")
  })

  it("uses canMention when the subject type has it", async () => {
    const { api, as, events } = setup(
      { subjects: { invoice: { canComment: () => true, canMention: ({ actor }) => actor.userId === "sam" } } },
      { invoice: { getOrgId: () => "acme", canView: () => true } }
    )
    await api.createThread(
      { ...onInvoice, comment: { body: `${mentionToken("ada")} ${mentionToken("sam")}` } },
      as("bob")
    )
    expect(events("comment.mentioned").map((event) => (event.data as { userId: string }).userId)).toEqual(["sam"])
  })
})

describe("editComment", () => {
  it("replaces the body, keeps the previous one in the event and mentions only new people", async () => {
    const { api, as, events } = setup()
    const { comment } = await api.createThread(
      { ...onInvoice, comment: { body: `Hi ${mentionToken("ada")}` } },
      as("bob")
    )
    const { comment: edited } = await api.editComment(
      { commentId: comment.id, body: `Hi ${mentionToken("ada")} and ${mentionToken("sam")}` },
      as("bob")
    )
    expect(edited.editedAt).toBeInstanceOf(Date)
    expect(edited.bodyText).toBe("Hi @[user:ada] and @[user:sam]")
    expect(events("comment.edited")[0]?.data).toMatchObject({ previousFormat: "text", previousBody: "Hi @[user:ada]" })
    expect(events("comment.mentioned").map((event) => (event.data as { userId: string }).userId)).toEqual([
      "ada",
      "sam"
    ])
    const same = await api.editComment({ commentId: comment.id, body: edited.body as string }, as("bob"))
    expect(same.comment).toEqual(edited)
    expect(events("comment.edited")).toHaveLength(1)
  })

  it("keeps the comment's format when the edit leaves it out, and shows the hook that format", async () => {
    const markdown = defineFormat({
      name: "markdown",
      schema: textFormat.schema,
      toText: (body) => body.replace(/[*_]/g, ""),
      mentions: () => []
    })
    const seen: unknown[] = []
    let forgets = false
    const { api, as } = setup({
      formats: [markdown],
      hooks: {
        before: {
          editComment: ({ input }) => {
            seen.push(input)
            return forgets ? { commentId: input.commentId, body: input.body } : input
          }
        }
      }
    })
    const { comment } = await api.createThread(
      { ...onInvoice, comment: { format: "markdown", body: "**Bold** claim" } } as never,
      as("bob")
    )
    const commentId = comment.id
    const edited = await api.editComment({ commentId, body: "**Bolder** claim" }, as("bob"))
    expect(edited.comment).toMatchObject({ format: "markdown", bodyText: "Bolder claim" })
    expect(seen).toEqual([{ commentId, format: "markdown", body: "**Bolder** claim" }])
    // A hook that leaves it out again changes nothing about it.
    forgets = true
    const again = await api.editComment({ commentId, body: "_Boldest_ claim" }, as("bob"))
    expect(again.comment).toMatchObject({ format: "markdown", bodyText: "Boldest claim" })
    const plain = await api.editComment({ commentId, format: "text", body: "_As typed_" }, as("bob"))
    expect(plain.comment).toMatchObject({ format: "markdown", bodyText: "As typed" })
    forgets = false
    const text = await api.editComment({ commentId, format: "text", body: "_As typed_" }, as("bob"))
    expect(text.comment).toMatchObject({ format: "text", bodyText: "_As typed_" })
  })

  it("doesn't bring back a comment that's deleted while the edit is on its way", async () => {
    let meanwhile = async (): Promise<unknown> => undefined
    const { api, as, events } = setup({
      hooks: {
        before: {
          editComment: async ({ input }) => {
            await meanwhile()
            return input
          }
        }
      }
    })
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "The total is 5" } }, as("bob"))
    await api.reply({ threadId: thread.id, body: "Noted" }, as("ada"))
    const edit = { commentId: comment.id, body: "The total is 6" }
    meanwhile = () => api.deleteComment({ commentId: comment.id }, as("ada"))
    await expectCode(api.editComment(edit, as("bob")), "CONFLICT")
    const { comments: left } = await api.getThread({ threadId: thread.id }, as("bob"))
    expect(left[0]).toMatchObject({ id: comment.id, body: null, bodyText: "", editedAt: null })
    expect(events("comment.edited")).toEqual([])
    const { comment: other } = await api.reply({ threadId: thread.id, body: "Sent" }, as("bob"))
    meanwhile = () => api.deleteThread({ threadId: thread.id }, as("ada"))
    await expectCode(api.editComment({ commentId: other.id, body: "Paid" }, as("bob")), "NOT_FOUND")
  })

  it("stays deleted when the delete comes right before the edit is saved", async () => {
    const { api, as, database } = setup()
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "The total is 5" } }, as("bob"))
    const { sqlite } = database
    const exec = sqlite.exec.bind(sqlite)
    vi.spyOn(sqlite, "exec").mockImplementationOnce((begin) => {
      exec(`UPDATE ${commentModel} SET body = NULL, "bodyText" = '', "deletedAt" = 1`)
      exec(begin)
    })
    await expectCode(api.editComment({ commentId: comment.id, body: "The total is 6" }, as("bob")), "CONFLICT")
    const { comments: left } = await api.getThread({ threadId: thread.id }, as("bob"))
    expect(left[0]).toMatchObject({ id: comment.id, body: null, bodyText: "", editedAt: null })
  })

  it("is only for the comment's author, while they can still comment", async () => {
    const { api, as } = setup()
    const { comment } = await api.createThread({ ...onInvoice, comment: { body: "Mine" } }, as("bob"))
    const refused = await expectCode(api.editComment({ commentId: comment.id, body: "Theirs" }, as("ada")), "FORBIDDEN")
    expect(refused.status).toBe(403)
    await expectCode(api.editComment({ commentId: "missing", body: "x" }, as("bob")), "NOT_FOUND")
    await api.reply({ threadId: comment.threadId, body: "Keeps the thread" }, as("bob"))
    await api.deleteComment({ commentId: comment.id }, as("bob"))
    // Its place in the thread is still there, so it isn't missing.
    await expectCode(api.editComment({ commentId: comment.id, body: "x" }, as("bob")), "CONFLICT")
  })
})

describe("deleteComment", () => {
  it("clears the text, keeps the place and drops the count", async () => {
    const { api, as, events } = setup()
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "First" } }, as("bob"))
    await api.reply({ threadId: thread.id, body: "Second" }, as("ada"))
    const deleted = await api.deleteComment({ commentId: comment.id }, as("bob"))
    expect(deleted).toMatchObject({ threadDeleted: false, comment: { body: null, bodyText: "" } })
    const { thread: after, comments } = await api.getThread({ threadId: thread.id }, as("bob"))
    expect(after.commentCount).toBe(1)
    expect(comments.map((entry) => entry.bodyText)).toEqual(["", "Second"])
    expect(events("comment.deleted")[0]?.data).toMatchObject({ previousBody: "First", previousText: "First" })
    expect(await api.deleteComment({ commentId: comment.id }, as("bob"))).toMatchObject({ threadDeleted: false })
    expect(events("comment.deleted")).toHaveLength(1)
  })

  it("deletes the thread with its last comment", async () => {
    const { api, as, events, database } = setup()
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "Only" } }, as("bob"))
    expect(await api.deleteComment({ commentId: comment.id }, as("bob"))).toMatchObject({ threadDeleted: true })
    await expectCode(api.getThread({ threadId: thread.id }, as("bob")), "NOT_FOUND")
    expect(events("thread.deleted")).toHaveLength(1)
    expect(events("thread.deleted")[0]?.data).toMatchObject({ commentIds: [comment.id] })
    expect(database.sqlite.prepare('SELECT COUNT(*) AS count FROM "comment"').get()).toEqual({ count: 0 })
  })

  it("takes one off the count when the same delete is sent twice at once, so the others' comments stay", async () => {
    const { api, as } = setup()
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "First" } }, as("bob"))
    const second = await api.reply({ threadId: thread.id, body: "Second" }, as("bob"))
    await api.reply({ threadId: thread.id, body: "Third" }, as("ada"))
    const twice = await Promise.all([1, 2].map(() => api.deleteComment({ commentId: comment.id }, as("bob"))))
    expect(twice).toMatchObject([
      { threadDeleted: false, comment: { body: null } },
      { threadDeleted: false, comment: { body: null } }
    ])
    expect((await api.getThread({ threadId: thread.id }, as("ada"))).thread.commentCount).toBe(2)
    await api.deleteComment({ commentId: second.comment.id }, as("bob"))
    const { comments } = await api.getThread({ threadId: thread.id }, as("ada"))
    expect(comments.map(({ bodyText }) => bodyText)).toEqual(["", "", "Third"])
  })

  it("lets moderators delete anyone's comment, and nobody else", async () => {
    const { api, as } = setup()
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "Mine" } }, as("bob"))
    await api.reply({ threadId: thread.id, body: "Keep the thread" }, as("bob"))
    await expectCode(api.deleteComment({ commentId: comment.id }, as("sam")), "FORBIDDEN")
    expect((await api.deleteComment({ commentId: comment.id }, as("ada"))).comment.deletedAt).toBeInstanceOf(Date)
  })
})

describe("thread actions", () => {
  it("resolves and reopens once each, recording who resolved", async () => {
    const { api, as, events } = setup()
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Fix" } }, as("bob"))
    const { thread: resolved } = await api.resolveThread({ threadId: thread.id }, as("ada"))
    expect(resolved).toMatchObject({ status: "resolved", resolvedBy: "ada" })
    expect((await api.resolveThread({ threadId: thread.id }, as("ada"))).thread).toEqual(resolved)
    const { thread: reopened } = await api.reopenThread({ threadId: thread.id }, as("bob"))
    expect(reopened).toMatchObject({ status: "open", resolvedAt: null, resolvedBy: null })
    expect(events().map((event) => event.type)).toEqual([
      "thread.created",
      "comment.created",
      "thread.resolved",
      "thread.reopened"
    ])
  })

  it("says that a thread is gone when someone deletes it while a change is on its way", async () => {
    let threadId = ""
    let isFirst = true
    const remove = async <Input>({ input }: { input: Input }) => {
      if (isFirst) {
        isFirst = false
        await api.deleteThread({ threadId }, as("ada"))
      }
      return input
    }
    const before = {
      resolveThread: remove,
      updateThread: remove,
      updateAnchor: remove,
      deleteThread: remove,
      reply: remove
    }
    const { api, as, events } = setup({ hooks: { before } })
    const anchor = { kind: "element", value: { selector: "#total" } } as const
    const calls = [
      () => api.resolveThread({ threadId }, as("ada")),
      () => api.updateThread({ threadId, metadata: { page: 2 } }, as("ada")),
      () => api.updateAnchor({ threadId, anchor }, as("ada")),
      () => api.deleteThread({ threadId }, as("ada")),
      () => api.reply({ threadId, body: "Done" }, as("ada"))
    ]
    for (const call of calls) {
      isFirst = false
      const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Fix" } }, as("bob"))
      threadId = thread.id
      isFirst = true
      await expectCode(call(), "NOT_FOUND")
    }
    expect(events("thread.created")).toHaveLength(calls.length)
    expect(events("comment.created")).toHaveLength(calls.length)
  })

  it("keeps no reply to a thread that's gone where foreign keys aren't enforced", async () => {
    let threadId = ""
    const { api, as, database } = setup({
      hooks: {
        before: {
          reply: async ({ input }) => {
            await api.deleteThread({ threadId }, as("ada"))
            return input
          }
        }
      }
    })
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Fix" } }, as("bob"))
    threadId = thread.id
    database.sqlite.exec("PRAGMA foreign_keys = OFF")
    await expectCode(api.reply({ threadId, body: "Done" }, as("ada")), "NOT_FOUND")
    expect(database.sqlite.prepare(`SELECT id FROM ${commentModel}`).all()).toEqual([])
  })

  it("lets the creator or a moderator update a thread, and only moderators change its visibility", async () => {
    const { api, as, events, send } = setup()
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Fix" } }, as("bob"))
    const { thread: updated } = await api.updateThread(
      { threadId: thread.id, additionalFields: { priority: "high", label: "tax" } },
      as("bob")
    )
    expect(updated).toMatchObject({ priority: "high", label: "tax" })
    expect(events("thread.updated")[0]?.data).toMatchObject({ previous: { priority: null, label: null } })
    const same = await api.updateThread({ threadId: thread.id, additionalFields: { priority: "high" } }, as("bob"))
    expect(same.thread).toEqual(updated)
    expect(events("thread.updated")).toHaveLength(1)
    await expectCode(api.updateThread({ threadId: thread.id, visibility: "staff" }, as("bob")), "FORBIDDEN")
    await expectCode(
      api.updateThread({ threadId: thread.id, additionalFields: { label: "x" } }, as("sam")),
      "FORBIDDEN"
    )
    expect((await send("PATCH", `/threads/${thread.id}`, { metadata: { a: 1 } }, "bob")).status).toBe(403)
    await expectCode(
      api.updateThread({ threadId: thread.id, visibility: "secret" } as never, as("ada")),
      "INVALID_INPUT"
    )
    expect(await api.updateThread({ threadId: thread.id, visibility: "staff" }, as("ada"))).toMatchObject({
      thread: { visibility: "staff" }
    })
    expect(await api.updateThread({ threadId: thread.id, metadata: { reviewed: true } }, as("ada"))).toMatchObject({
      thread: { metadata: { reviewed: true } }
    })
    expect(await api.updateThread({ threadId: thread.id, metadata: null }, as("ada"))).toMatchObject({
      thread: { metadata: null }
    })
    // Moved to staff, the thread is out of its creator's sight.
    await expectCode(api.getThread({ threadId: thread.id }, as("bob")), "NOT_FOUND")
  })

  it("lets clients write metadata a subject type's schema allows", async () => {
    const { send } = setup(
      {
        subjects: {
          invoice: {
            canComment: () => true,
            metadata: {
              "~standard": {
                version: 1,
                vendor: "test",
                validate: (value) =>
                  typeof (value as { color?: unknown }).color === "string"
                    ? { value: value as Record<string, unknown> }
                    : { issues: [{ message: "Needs a color." }] }
              }
            }
          }
        }
      },
      { invoice: { getOrgId: () => "acme", canView: () => true } }
    )
    const created = await send(
      "POST",
      "/threads",
      { ...onInvoice, comment: { body: "x" }, metadata: { color: "red" } },
      "bob"
    )
    const { thread } = (await created.json()) as { thread: CommentThread }
    expect(thread.metadata).toEqual({ color: "red" })
    const refused = await send("PATCH", `/threads/${thread.id}`, { metadata: { size: 1 } }, "bob")
    expect(await refused.json()).toMatchObject({ error: { code: "INVALID_INPUT" } })
  })

  it("moves anchors for the creator or a moderator, reporting the previous one", async () => {
    const { api, as, events } = setup()
    const anchor = { kind: "element", value: { selector: "#total" }, version: "v1" } as const
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Here" }, anchor }, as("bob"))
    await expectCode(api.updateAnchor({ threadId: thread.id, anchor }, as("sam")), "FORBIDDEN")
    await expectCode(api.removeAnchor({ threadId: thread.id }, as("sam")), "FORBIDDEN")
    const { thread: moved } = await api.updateAnchor(
      { threadId: thread.id, anchor: { kind: "element", value: { selector: "#subtotal" }, version: "v2" } },
      as("bob")
    )
    expect(moved).toMatchObject({
      anchor: { kind: "element", value: { selector: "#subtotal" }, version: "v2" }
    })
    expect(events("thread.anchorUpdated")[0]?.data).toMatchObject({
      previousAnchor: { kind: "element", value: { selector: "#total" }, version: "v1" }
    })
    const { thread: whole } = await api.removeAnchor({ threadId: thread.id }, as("ada"))
    expect(whole).toMatchObject({ anchor: null })
    await api.updateAnchor({ threadId: thread.id, anchor }, as("ada"))
    expect(events("thread.anchorUpdated")[2]?.data).toMatchObject({ previousAnchor: null })
  })

  it("writes nothing and tells nobody when a thread is already where it's put", async () => {
    const { api, as, events } = setup()
    const anchor = { kind: "element", value: { selector: "#total" }, version: "v1" } as const
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Here" }, anchor }, as("bob"))
    const threadId = thread.id
    expect((await api.updateAnchor({ threadId, anchor }, as("bob"))).thread).toEqual(thread)
    expect(events("thread.anchorUpdated")).toHaveLength(0)
    // The same spot in another version of the content is a change.
    await api.updateAnchor({ threadId, anchor: { ...anchor, version: "v2" } }, as("bob"))
    expect(events("thread.anchorUpdated")).toHaveLength(1)
    const { thread: whole } = await api.removeAnchor({ threadId }, as("bob"))
    expect((await api.removeAnchor({ threadId }, as("bob"))).thread).toEqual(whole)
    expect(events("thread.anchorUpdated")).toHaveLength(2)
    expect(events("thread.anchorUpdated")[1]?.data).toMatchObject({
      thread: { anchorKind: null, anchor: null, anchorVersion: null },
      previousAnchor: { kind: "element", value: { selector: "#total" }, version: "v2" }
    })
    await expectCode(api.updateAnchor({ threadId, anchor: null } as never, as("bob")), "INVALID_INPUT")
  })

  it("lets only moderators delete a thread, with all its comments", async () => {
    const { api, as, events, database } = setup()
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "One" } }, as("bob"))
    const { comment: reply } = await api.reply({ threadId: thread.id, body: "Two" }, as("bob"))
    await expectCode(api.deleteThread({ threadId: thread.id }, as("bob")), "FORBIDDEN")
    expect(await api.deleteThread({ threadId: thread.id }, as("ada"))).toBeUndefined()
    await expectCode(api.deleteThread({ threadId: thread.id }, as("ada")), "NOT_FOUND")
    expect(events("thread.deleted")).toHaveLength(1)
    const deleted = events("thread.deleted")[0]?.data as { commentIds: string[] } | undefined
    expect(deleted?.commentIds.sort()).toEqual([comment.id, reply.id].sort())
    expect(database.sqlite.prepare('SELECT COUNT(*) AS count FROM "comment"').get()).toEqual({ count: 0 })
  })
})

describe("before hooks", () => {
  it("can change the input but not the subject, and re-checks access for a new visibility", async () => {
    const { api, as } = setup({
      hooks: {
        before: {
          createThread: ({ input }) => ({
            ...input,
            subjectId: "inv-2",
            comment: { ...input.comment, body: `${String(input.comment.body)} (edited)` }
          }),
          reply: ({ input }) => ({ ...input, threadId: "elsewhere" })
        }
      }
    })
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "Hi" } }, as("bob"))
    expect(thread.subjectId).toBe("inv-1")
    expect(comment.body).toBe("Hi (edited)")
    const answer = await api.reply({ threadId: thread.id, body: "Here" }, as("bob"))
    expect(answer.comment.threadId).toBe(thread.id)
  })

  it("refuses with a hook's comments error code, or REJECTED_BY_HOOK for other errors", async () => {
    const { CommentsError } = await import("./index.js")
    const { send, api, as } = setup({
      hooks: {
        before: {
          createThread: ({ input }) => {
            if (input.comment.body === "Spam") {
              throw new CommentsError("RATE_LIMITED", "Slow down.")
            }
            return input
          },
          resolveThread: ({ thread, actor, input }) => {
            if ((thread as CommentThread).createdBy !== actor?.userId) {
              throw new TypeError("Only the creator resolves.")
            }
            return input
          },
          updateThread: () => ({ threadId: 5 }) as never
        }
      }
    })
    const limited = await send("POST", "/threads", { ...onInvoice, comment: { body: "Spam" } }, "bob")
    expect(limited.status).toBe(429)
    expect(await limited.json()).toMatchObject({ error: { code: "RATE_LIMITED", message: "Slow down." } })
    const { thread } = await api.createThread(
      { ...onInvoice, comment: { body: "Hi" } },
      { author: { type: "system", name: "Seed" } }
    )
    await expectCode(api.resolveThread({ threadId: thread.id }, as("bob")), "REJECTED_BY_HOOK")
    await expectCode(api.updateThread({ threadId: thread.id }, as("ada")), "INVALID_INPUT")
  })

  it("run on moving a thread and on taking it off its spot, each on its own", async () => {
    const ran: string[] = []
    const { api, as, events } = setup({
      hooks: {
        before: {
          updateAnchor: ({ input }) => {
            ran.push("updateAnchor")
            return input
          },
          removeAnchor: ({ input, thread }) => {
            ran.push("removeAnchor")
            if (thread?.anchorVersion === "locked") {
              throw new Error("It stays here.")
            }
            return input
          }
        }
      }
    })
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Here" } }, as("bob"))
    const threadId = thread.id
    const anchor = { kind: "element", value: { selector: "#total" } } as const
    await api.updateAnchor({ threadId, anchor }, as("bob"))
    await api.removeAnchor({ threadId }, as("bob"))
    expect(ran).toEqual(["updateAnchor", "removeAnchor"])
    await api.updateAnchor({ threadId, anchor: { ...anchor, version: "locked" } }, as("bob"))
    await expectCode(api.removeAnchor({ threadId }, as("bob")), "REJECTED_BY_HOOK")
    expect(events("thread.anchorUpdated")).toHaveLength(3)
  })

  it("don't run again for what's already done, so a repeat isn't refused", async () => {
    const ran: string[] = []
    const track =
      (name: string) =>
      <Input>({ input }: { input: Input }) => {
        ran.push(name)
        return input
      }
    const { api, as } = setup({
      hooks: {
        before: {
          resolveThread: track("resolveThread"),
          reopenThread: track("reopenThread"),
          removeAnchor: track("removeAnchor"),
          deleteComment: track("deleteComment")
        }
      }
    })
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { body: "Hi" } }, as("bob"))
    await api.reply({ threadId: thread.id, body: "Keep the thread" }, as("bob"))
    const target = { threadId: thread.id }
    await api.reopenThread(target, as("bob"))
    await api.removeAnchor(target, as("bob"))
    expect(ran).toEqual([])
    for (let time = 0; time < 2; time += 1) {
      await api.resolveThread(target, as("bob"))
      await api.deleteComment({ commentId: comment.id }, as("bob"))
    }
    expect(ran).toEqual(["resolveThread", "deleteComment"])
  })

  it("can't add fields the action doesn't have", async () => {
    const { api, as } = setup({
      hooks: { before: { reply: ({ input }) => ({ ...input, visibility: "staff" }) as typeof input } }
    })
    const { thread } = await api.createThread({ ...onInvoice, comment: { body: "Hi" } }, as("bob"))
    await expectCode(api.reply({ threadId: thread.id, body: "Hi" }, as("bob")), "INVALID_INPUT")
    expect((await api.getThread({ threadId: thread.id }, as("bob"))).comments).toHaveLength(1)
  })

  it("re-checks access when a hook moves a thread to another visibility", async () => {
    const { api, as } = setup({
      hooks: { before: { createThread: ({ input }) => ({ ...input, visibility: "staff" }) } }
    })
    await expectCode(api.createThread({ ...onInvoice, comment: { body: "Hi" } }, as("bob")), "NOT_FOUND")
    expect((await api.createThread({ ...onInvoice, comment: { body: "Hi" } }, as("sam"))).thread.visibility).toBe(
      "staff"
    )
  })
})
