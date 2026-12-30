import { mentions, mentionToken } from "@better-apps/mentions"
import { createTestApp } from "@better-apps/testing"
import type { Author, BetterAppsEvent } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import {
  expectCode,
  options,
  setup,
  subjects,
  users,
  visiting,
  visitorHeaders,
  whenShared,
  type TestShare
} from "../test/app.js"
import {
  commentMentions,
  commentModel,
  comments,
  defineFormat,
  threadModel,
  type CommentsOptions,
  type HookArgs
} from "./index.js"

const invoice = { subjectType: "invoice", subjectId: "inv-1" } as const
const canComment = { metadata: { canComment: true } }
const forAnyone: TestShare = { subjectId: "inv-1", ...canComment }
const forSam: TestShare = { ...forAnyone, person: { id: "sam@client.example", name: "Sam Reyes" } }
const forAnn: TestShare = { ...forAnyone, person: { id: "ann@client.example", name: "Ann Ito" } }

/** An app where the test shares let people comment, and a thread of Ada's on an invoice. */
async function shared(extra: Partial<CommentsOptions> = {}) {
  const app = setup({ ...whenShared, ...extra })
  const { api, as } = app
  const { thread, comment } = await api.createThread({ ...invoice, comment: { body: "Is this right?" } }, as("ada"))
  app.clearEvents()
  /** A visitor's options for server code, and who they're shown to be on the invoice. */
  const visit = async (shares: readonly TestShare[], guest?: string) => {
    const options = { actor: null, request: visiting(shares, guest) }
    const { viewer } = await api.listThreads(invoice, options)
    return { options, viewer, author: viewer.author as Author }
  }
  return { ...app, thread, comment, visit }
}

describe("guests", () => {
  it("comment, with the name they typed, as someone nobody checked", async () => {
    const { api, visit, thread, as, events } = await shared()
    const { options: guest, viewer, author } = await visit([forAnyone], "a")
    expect(viewer).toEqual({
      author: { type: "guest", name: "", id: expect.stringMatching(/^[0-9a-f]{32}$/) },
      canComment: true,
      canModerate: false
    })
    const started = await api.createThread(
      { ...invoice, comment: { body: "Hi" }, author: { ...author, name: " Sam Reyes " } as Author },
      guest
    )
    expect(started.thread).toMatchObject({ createdBy: null, createdByType: "guest" })
    expect(started.comment).toMatchObject({ authorType: "guest", authorId: null, authorName: "Sam Reyes", mine: true })
    const answer = await api.reply({ threadId: thread.id, body: "Yes", author }, guest)
    expect(answer.comment).toMatchObject({ authorType: "guest", authorName: "", body: "Yes", mine: true })

    // Members see the guest's id, never as a user's, and that nobody checked the name.
    const read = await api.getThread({ threadId: started.thread.id }, as("bob"))
    const { id } = author as { id: string }
    expect(read.thread).toMatchObject({ createdBy: id, createdByType: "guest" })
    expect(read.comments[0]).toMatchObject({ authorType: "guest", authorId: id, authorName: "Sam Reyes", mine: false })
    expect(read.users).toEqual({})
    expect(events("comment.created").at(-1)?.author).toEqual({ type: "guest", name: "", id })
    expect(events("thread.created").at(-1)?.author).toEqual({ type: "guest", name: "Sam Reyes", id })

    const tooLong = { ...author, name: "x".repeat(101) } as Author
    await expectCode(api.reply({ threadId: thread.id, body: "Hi", author: tooLong }, guest), "INVALID_INPUT")
  })

  it("change only their own comments, and can't pass as each other with an id they read", async () => {
    const { api, visit, thread, as } = await shared()
    const one = await visit([forAnyone], "a")
    const two = await visit([forAnyone], "b")
    const { comment } = await api.reply({ threadId: thread.id, body: "Mine", author: one.author }, one.options)
    const seen = await api.getThread({ threadId: thread.id }, two.options)
    expect(seen.comments.map(({ mine, body }) => ({ mine, body }))).toEqual([
      { mine: false, body: null },
      { mine: false, body: null }
    ])
    const commentId = comment.id
    await expectCode(api.editComment({ commentId, body: "Theirs", author: two.author }, two.options), "FORBIDDEN")
    await expectCode(api.deleteComment({ commentId, author: two.author }, two.options), "FORBIDDEN")
    await expectCode(api.editComment({ commentId, body: "Theirs", author: one.author }, two.options), "CONFLICT")

    // An id a member read isn't the secret in the cookie, so a browser that sends it is another guest, or none.
    const { authorId } = (await api.getThread({ threadId: thread.id }, as("bob"))).comments[1] ?? { authorId: null }
    const forged = new Request("https://app.test/", {
      headers: { ...visitorHeaders([forAnyone]), cookie: `better-apps-guest=${authorId}` }
    })
    const thief = { actor: null, request: forged }
    expect((await api.listThreads(invoice, thief)).viewer).toEqual({
      author: null,
      canComment: false,
      canModerate: false
    })
    await expectCode(api.editComment({ commentId, body: "Theirs", author: one.author }, thief), "UNAUTHENTICATED")

    const edited = await api.editComment({ commentId, body: "Mine, edited", author: one.author }, one.options)
    expect(edited.comment).toMatchObject({ body: "Mine, edited", mine: true, authorId: null })
    expect((await api.deleteComment({ commentId, author: one.author }, one.options)).comment).toMatchObject({
      body: null,
      mine: true
    })
  })

  it("resolve, reopen and change their own threads, but not anyone else's", async () => {
    const { api, visit, thread, as } = await shared()
    const { options: guest, author } = await visit([forAnyone], "a")
    expect((await api.resolveThread({ threadId: thread.id, author }, guest)).thread).toMatchObject({
      status: "resolved",
      resolvedBy: null,
      resolvedByType: "guest"
    })
    const resolved = await api.getThread({ threadId: thread.id }, as("bob"))
    expect(resolved.thread).toMatchObject({ resolvedBy: (author as { id: string }).id, resolvedByType: "guest" })
    expect(Object.keys(resolved.users)).toEqual(["ada"])
    expect((await api.reopenThread({ threadId: thread.id, author }, guest)).thread).toMatchObject({
      resolvedByType: null
    })

    const anchor = { kind: "element", value: { selector: "#total" } } as const
    await expectCode(api.updateAnchor({ threadId: thread.id, anchor, author }, guest), "FORBIDDEN")
    const own = await api.createThread({ ...invoice, comment: { body: "Mine" }, author }, guest)
    const target = { threadId: own.thread.id, author }
    expect((await api.updateAnchor({ ...target, anchor }, guest)).thread).toMatchObject({ anchor })
    expect((await api.removeAnchor(target, guest)).thread).toMatchObject({ anchor: null })
    expect((await api.updateThread({ ...target, additionalFields: { label: "tax" } }, guest)).thread).toMatchObject({
      label: "tax"
    })
    await expectCode(api.updateThread({ ...target, visibility: "staff" }, guest), "FORBIDDEN")
    await expectCode(api.deleteThread(target, guest), "FORBIDDEN")
  })

  it("can give a thread metadata when they start it, but not replace what they can't see later", async () => {
    const invoiceRules = { ...whenShared.subjects.invoice, metadata: z.record(z.string(), z.unknown()) }
    const { api, as, send, visit } = await shared({ subjects: { ...whenShared.subjects, invoice: invoiceRules } })
    const { options: guest, author } = await visit([forAnyone], "a")
    const ask = async (method: string, path: string, body: object) =>
      send(method, path, body, null, {
        ...visitorHeaders([forAnyone], "a"),
        "shown-author": JSON.stringify(author)
      })
    const started = await ask("POST", "/threads", {
      ...invoice,
      comment: { body: "Mine" },
      metadata: { page: 2 }
    })
    const { thread: own } = (await started.json()) as { thread: { id: string; metadata: unknown } }
    expect(own.metadata).toBeNull()
    const stored = async () => (await api.getThread({ threadId: own.id }, as("ada"))).thread.metadata
    expect(await stored()).toEqual({ page: 2 })
    await api.updateThread({ threadId: own.id, metadata: { page: 2, ticket: "T-1" } }, as("ada"))

    for (const metadata of [{ page: 3 }, null]) {
      expect((await ask("PATCH", `/threads/${own.id}`, { metadata })).status).toBe(403)
      await expectCode(api.updateThread({ threadId: own.id, metadata, author }, guest), "FORBIDDEN")
    }
    expect((await ask("PATCH", `/threads/${own.id}`, { additionalFields: { label: "tax" } })).status).toBe(200)
    expect(await stored()).toEqual({ page: 2, ticket: "T-1" })
  })

  it("get what their first attempt wrote when a retry repeats its ids", async () => {
    const { api, visit } = await shared()
    const one = await visit([forAnyone], "a")
    const two = await visit([forAnyone], "b")
    const input = {
      ...invoice,
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      comment: { id: "01ARZ3NDEKTSV4RRFFQ69G5FAW", body: "Hi" }
    }
    const first = await api.createThread({ ...input, author: one.author }, one.options)
    expect(await api.createThread({ ...input, author: one.author }, one.options)).toEqual(first)
    await expectCode(api.createThread({ ...input, author: two.author }, two.options), "INVALID_INPUT")
  })
})

describe("people a share was made for", () => {
  it("comment by name, without their address reaching any browser", async () => {
    const { api, visit, thread, send, as } = await shared()
    const sam = await visit([forSam])
    const { author } = sam
    expect(author).toEqual({ type: "external", name: "Sam Reyes", id: expect.stringMatching(/^[0-9a-f]{32}$/) })
    // The name comes from the share, whatever the write says.
    const answer = await api.reply(
      { threadId: thread.id, body: "Approved", author: { ...author, name: "Ada" } as Author },
      sam.options
    )
    expect(answer.comment).toMatchObject({
      authorType: "external",
      authorName: "Sam Reyes",
      authorId: null,
      mine: true
    })
    await api.resolveThread({ threadId: thread.id, author }, sam.options)

    const read = async (path: string, shares: TestShare[], guest?: string) =>
      (await send("GET", path, undefined, null, visitorHeaders(shares, guest))).text()
    for (const text of [
      await read(`/threads/${thread.id}`, [forSam]),
      await read(`/threads/${thread.id}`, [forAnyone], "a"),
      await read(`/comments/${answer.comment.id}`, [forSam]),
      await read("/threads?subjectType=invoice&subjectId=inv-1", [forSam]),
      JSON.stringify(answer)
    ]) {
      expect(text).not.toContain("sam@client.example")
    }
    // The team already knows who Sam is.
    const seen = await api.getThread({ threadId: thread.id }, as("bob"))
    expect(seen.comments[1]).toMatchObject({ authorType: "external", authorId: "sam@client.example", mine: false })
    expect(seen.users).not.toHaveProperty("sam@client.example")
  })

  it("never get each other's words, when a browser opened links for two of them", async () => {
    const { api, visit, thread } = await shared()
    const ann = await visit([forAnn])
    // The link for Sam was opened after the page showed Ann.
    const both = { actor: null, request: visiting([forAnn, forSam]) }
    await expectCode(api.reply({ threadId: thread.id, body: "From Ann", author: ann.author }, both), "CONFLICT")
    const { viewer } = await api.getThread({ threadId: thread.id }, both)
    expect(viewer.author).toMatchObject({ type: "external", name: "Sam Reyes" })
    await api.reply({ threadId: thread.id, body: "From Sam", author: viewer.author }, both)
  })

  it("are someone else than a guest who types their name", async () => {
    const { api, visit, thread } = await shared()
    const sam = await visit([forSam])
    const { comment } = await api.reply({ threadId: thread.id, body: "Mine", author: sam.author }, sam.options)
    const guest = await visit([forAnyone], "a")
    const named = { ...guest.author, name: "Sam Reyes" } as Author
    const fake = await api.reply({ threadId: thread.id, body: "Also me", author: named }, guest.options)
    expect(fake.comment.authorType).toBe("guest")
    await expectCode(
      api.editComment({ commentId: comment.id, body: "Not Sam", author: named }, guest.options),
      "FORBIDDEN"
    )
  })
})

describe("who a write says it's from", () => {
  it("must still be there, so nothing a member typed goes out as someone else", async () => {
    const { api, as, thread } = await shared()
    const { viewer } = await api.getThread({ threadId: thread.id }, as("bob"))
    expect(viewer).toEqual({ author: { type: "user", userId: "bob" }, canComment: true, canModerate: false })
    const { author } = viewer
    const input = { threadId: thread.id, body: "Typed while signed in", author }
    // Bob's session ended. The browser once opened a link for anyone, or Sam's, or has nothing at all.
    for (const request of [visiting([forAnyone], "a"), visiting([forSam]), visiting([])]) {
      await expectCode(api.reply(input, { actor: null, request }), "UNAUTHENTICATED")
      await expectCode(
        api.createThread({ ...invoice, comment: { body: "Hi" }, author }, { actor: null, request }),
        "UNAUTHENTICATED"
      )
    }
    await expectCode(api.reply(input, as("ada")), "CONFLICT")
    expect((await api.reply(input, as("bob"))).comment).toMatchObject({ authorId: "bob", mine: true })
  })

  it("can be left out by a signed-in user only", async () => {
    const { api, as, visit, thread } = await shared()
    const guest = await visit([forAnyone], "a")
    await expectCode(api.reply({ threadId: thread.id, body: "Hi" }, guest.options), "UNAUTHENTICATED")
    await expectCode(api.reply({ threadId: thread.id, body: "Hi", author: null }, guest.options), "UNAUTHENTICATED")
    const { comment } = await api.reply({ threadId: thread.id, body: "Hi", author: null }, as("bob"))
    expect(comment.authorId).toBe("bob")
    // A guest who has signed in since is someone else.
    const signedIn = { ...as("bob"), request: guest.options.request }
    await expectCode(api.reply({ threadId: thread.id, body: "Hi", author: guest.author }, signedIn), "CONFLICT")
  })

  it("is up to trusted server code, which can write as a guest too", async () => {
    const { api, thread } = await shared()
    const author = { type: "guest", name: "Kim", id: "0123456789abcdef" } as const
    const { comment } = await api.reply({ threadId: thread.id, body: "Sent by email" }, { author })
    expect(comment).toMatchObject({ authorType: "guest", authorId: author.id, authorName: "Kim", mine: true })
    expect((await api.getThread({ threadId: thread.id }, { author })).viewer).toEqual({
      author,
      canComment: true,
      canModerate: true
    })
    expect((await api.listThreads(invoice)).viewer).toEqual({ author: null, canComment: false, canModerate: true })
    await expectCode(api.reply({ threadId: thread.id, body: "Hi" }), "UNAUTHENTICATED")
  })
})

describe("canCommentWhenShared", () => {
  it("counts for the next comment when what's shared changes", async () => {
    const { api, visit, thread } = await shared()
    const { author } = await visit([forAnyone], "a")
    const write = async (shares: TestShare[]) =>
      api.reply({ threadId: thread.id, body: "Hi", author }, { actor: null, request: visiting(shares, "a") })
    expect((await write([forAnyone])).comment.mine).toBe(true)
    await expectCode(write([{ ...forAnyone, metadata: { canComment: false } }]), "FORBIDDEN")
    // One yes among several shares is enough.
    await write([{ subjectId: "inv-1" }, forAnyone])
    await expectCode(write([]), "UNAUTHENTICATED")
    await expectCode(write([{ ...forAnyone, subjectId: "inv-2" }]), "UNAUTHENTICATED")
  })

  it("lets signed-in people from outside comment as themselves, and sees who's asking", async () => {
    const { invoice: rules } = whenShared.subjects
    const { api, as, thread } = await shared({
      subjects: {
        invoice: { ...rules, canCommentWhenShared: (args) => args.actor !== null && rules.canCommentWhenShared(args) }
      }
    })
    const gus = { ...as("gus"), request: visiting([forSam], "a") }
    const { comment, thread: changed } = await api.reply({ threadId: thread.id, body: "From Globex" }, gus)
    // Gus opened Sam's link, and is still Gus. Outside the organization, he gets names in place of ids.
    expect(comment).toMatchObject({
      authorType: "user",
      authorId: null,
      authorName: "Gus Globex",
      body: "From Globex",
      mine: true
    })
    expect(changed.createdBy).toBeNull()
    expect((await api.getThread({ threadId: thread.id }, as("bob"))).comments[1]).toMatchObject({ authorId: "gus" })
    const guest = { actor: null, request: visiting([forAnyone], "a") }
    expect((await api.listThreads(invoice, guest)).viewer.canComment).toBe(false)
  })

  it("adds to what a member can already do, without hiding anything from them", async () => {
    const { api, as } = await shared()
    const locked = { subjectType: "invoice", subjectId: "inv-locked" } as const
    const bob = { ...as("bob"), request: visiting([{ ...forAnyone, subjectId: "inv-locked" }]) }
    await expectCode(api.createThread({ ...locked, comment: { body: "Hi" } }, as("bob")), "FORBIDDEN")
    expect((await api.createThread({ ...locked, comment: { body: "Hi" } }, bob)).thread.createdBy).toBe("bob")
    const { users: suggested } = await api.suggestMentionsForNewThread({ ...locked, query: "ada" }, bob)
    expect(suggested.map((user) => user.id)).toEqual(["ada"])
  })

  it("reaches default threads only, and never lets anyone moderate", async () => {
    const { api, as, visit, comment } = await shared()
    const staff = await api.createThread({ ...invoice, comment: { body: "Margins" }, visibility: "staff" }, as("ada"))
    const { options: guest, author } = await visit([forAnyone], "a")
    expect((await api.listThreads(invoice, guest)).threads.map((found) => found.id)).not.toContain(staff.thread.id)
    await expectCode(api.reply({ threadId: staff.thread.id, body: "Hi", author }, guest), "UNAUTHENTICATED")
    await expectCode(
      api.createThread({ ...invoice, comment: { body: "Hi" }, visibility: "staff", author }, guest),
      "UNAUTHENTICATED"
    )
    await expectCode(api.deleteComment({ commentId: comment.id, author }, guest), "FORBIDDEN")
    // An admin of another organization is an outsider here.
    const gus = { ...as("gus"), request: visiting([forAnyone]) }
    await expectCode(api.deleteComment({ commentId: comment.id }, gus), "FORBIDDEN")
    await expectCode(api.reply({ threadId: staff.thread.id, body: "Hi" }, gus), "NOT_FOUND")
  })

  it("lets guests comment on a public page once it's shared with them", async () => {
    const { api } = await shared()
    const page = { subjectType: "page", subjectId: "about" } as const
    const visitor = (shares: TestShare[]) => ({ actor: null, request: visiting(shares, "a") })
    const reading = await api.listThreads(page, visitor([]))
    expect(reading.viewer).toEqual({ author: null, canComment: false, canModerate: false })
    const guest = visitor([{ subjectType: "page", subjectId: "about", ...canComment }])
    const { viewer } = await api.listThreads(page, guest)
    const { comment } = await api.createThread({ ...page, comment: { body: "Nice" }, author: viewer.author }, guest)
    expect(comment).toMatchObject({ authorType: "guest", mine: true })
    await expectCode(api.suggestMentionsForNewThread({ ...page, query: "a" }, guest), "FORBIDDEN")
  })
})

describe("mentions from people a share let in", () => {
  it("stay the plain text they typed, and nobody is suggested", async () => {
    const { api, as, visit, thread, events } = await shared()
    const { options: guest, author } = await visit([forAnyone], "a")
    const body = `Ask ${mentionToken("ada")} or @[team]`
    const { comment } = await api.reply({ threadId: thread.id, body, author }, guest)
    // They read it as they typed it, and what they get to edit doesn't turn into a mention either.
    expect(comment).toMatchObject({ bodyText: "Ask @[user:ada] or @[team]", mine: true })
    await api.editComment({ commentId: comment.id, body: `${String(comment.body)}!`, author }, guest)
    const read = await api.getThread({ threadId: thread.id }, guest)
    expect(read.comments[1]?.bodyText).toBe("Ask @[user:ada] or @[team]!")
    expect(events("comment.mentioned")).toEqual([])
    expect((await api.getThread({ threadId: thread.id }, as("bob"))).users).not.toHaveProperty("bob")
    await expectCode(api.suggestMentions({ threadId: thread.id, query: "a" }, guest), "FORBIDDEN")
    await expectCode(api.suggestMentionsForNewThread({ ...invoice, query: "a" }, guest), "FORBIDDEN")
  })

  it("are refused in a format whose mentions aren't text", async () => {
    const block = defineFormat<"block", { text: string; who?: string }>({
      name: "block",
      schema: {
        "~standard": { version: 1, vendor: "test", validate: (value) => ({ value: value as { text: string } }) }
      },
      toText: (body, names) => (body.who && names ? `${body.text} @${names(body.who) ?? "Former user"}` : body.text),
      mentions: (body) => (body.who ? [body.who] : [])
    })
    const { api, visit, thread } = await shared({ formats: [block] })
    const { options: sam, author } = await visit([forSam])
    const write = async (body: { text: string; who?: string }) =>
      api.reply({ threadId: thread.id, format: "block", body, author } as never, sam)
    await expectCode(write({ text: "Hi", who: "ada" }), "FORBIDDEN")
    expect((await write({ text: "Hi" })).comment.body).toEqual({ text: "Hi" })
    // Server code wrote this one for Sam, with a mention. Sam gets the name in its text, and no body with an id in it.
    const forSamByServer = { author: { type: "external", name: "Sam Reyes", id: "sam@client.example" } } as const
    await api.reply({ threadId: thread.id, format: "block", body: { text: "Hi", who: "ada" } } as never, forSamByServer)
    await api.reply({ threadId: thread.id, body: `Hi ${mentionToken("ada")}` }, forSamByServer)
    const { comments: read } = await api.getThread({ threadId: thread.id }, sam)
    expect(read.slice(2)).toMatchObject([
      { mine: true, body: null, bodyText: "Hi @Ada Lovelace" },
      { mine: true, body: "Hi @Ada Lovelace", bodyText: "Hi @Ada Lovelace" }
    ])
  })
})

describe("before hooks for visitors", () => {
  it("get the visitor and their request, and can refuse them", async () => {
    const seen: HookArgs<unknown>[] = []
    const { CommentsError } = await import("./index.js")
    const { api, as, visit, thread } = await shared({
      hooks: {
        before: {
          reply: (args) => {
            seen.push(args)
            if (args.author.type === "guest" && args.author.name === "") {
              throw new CommentsError("INVALID_INPUT", "Say who you are.")
            }
            return args.input
          }
        }
      }
    })
    const { options: guest, author } = await visit([forAnyone], "a")
    await expectCode(api.reply({ threadId: thread.id, body: "Hi", author }, guest), "INVALID_INPUT")
    await api.reply({ threadId: thread.id, body: "Hi", author: { ...author, name: "Kim" } as Author }, guest)
    expect(seen[1]).toMatchObject({ actor: null, author: { type: "guest", name: "Kim" } })
    expect(seen[1]?.request).toBe(guest.request)
    expect(seen[1]?.input).toEqual({ threadId: thread.id, body: "Hi" })
    await api.reply({ threadId: thread.id, body: "Hi" }, as("bob"))
    expect(seen[2]).toMatchObject({ actor: { userId: "bob" }, author: { type: "user", userId: "bob" }, request: null })
  })
})

describe("live events for visitors", () => {
  it("say which comments are theirs, with the body they can edit", async () => {
    const { api, identity, visit, thread, events } = await shared()
    const one = await visit([forAnyone], "a")
    const two = await visit([forAnyone], "b")
    const { comment } = await api.reply({ threadId: thread.id, body: "Mine", author: one.author }, one.options)
    const event = events("comment.created")[0] as BetterAppsEvent
    const shown = await api.toClientEvents({
      event,
      viewers: [one.options, two.options, { actor: identity.actor("bob") }, { actor: null }]
    })
    const id = (one.author as { id: string }).id
    expect(shown.map((found) => found && "comment" in found && found.comment)).toMatchObject([
      { mine: true, body: "Mine", authorId: null, bodyText: "Mine" },
      { mine: false, body: null, authorId: null, bodyText: "Mine" },
      { mine: false, body: "Mine", authorId: id },
      null
    ])
    // What the event said is what a read says, so editing works after it.
    const read = await api.getThread({ threadId: thread.id }, one.options)
    const { createdAt: _, ...said } = (shown[0] as unknown as { comment: { createdAt: string } }).comment
    expect(read.comments[1]).toMatchObject(said)
    await api.editComment({ commentId: comment.id, body: "Mine, edited", author: one.author }, one.options)
  })
})

describe("removePerson", () => {
  it("erases someone's words, name and id in one organization, deleted comments included, and leaves another's", async () => {
    const { app, api, as, visit, thread, events } = await shared()
    const sam = await visit([forSam])
    const by = { author: sam.author }
    await api.reply({ threadId: thread.id, body: "My words", ...by }, sam.options)
    const deleted = await api.reply({ threadId: thread.id, body: "Deleted words", ...by }, sam.options)
    await api.deleteComment({ commentId: deleted.comment.id, ...by }, sam.options)
    const own = await api.createThread({ ...invoice, comment: { body: "My thread" }, ...by }, sam.options)
    await api.resolveThread({ threadId: thread.id, ...by }, sam.options)
    const elsewhere = { subjectType: "invoice", subjectId: "inv-globex" } as const
    const globex = { actor: null, request: visiting([{ ...forSam, subjectId: "inv-globex" }]) }
    const { viewer } = await api.listThreads(elsewhere, globex)
    await api.createThread({ ...elsewhere, comment: { body: "Words for Globex" }, author: viewer.author }, globex)

    expect(await api.removePerson({ id: "sam@client.example", orgId: "acme" })).toEqual({ done: true })
    const rows = async (orgId: string) =>
      JSON.stringify(
        await Promise.all(
          [threadModel, commentModel].map(async (model) =>
            app.db.findMany({ model, where: [{ field: "orgId", value: orgId }] })
          )
        )
      )
    expect(await rows("acme")).not.toMatch(/sam@client|Sam Reyes|words|My thread/i)
    expect(await rows("globex")).toMatch(/sam@client.*Sam Reyes.*Words for Globex/)
    expect(events("person.removed")).toMatchObject([
      { data: { id: "sam@client.example", orgId: "acme", commentIds: expect.any(Array) } }
    ])
    // The places stay, so what others wrote still reads in order, and nobody owns them.
    const read = await api.getThread({ threadId: thread.id }, as("bob"))
    expect(read.comments).toHaveLength(3)
    expect(read.thread).toMatchObject({ status: "resolved", resolvedBy: null, resolvedByType: "external" })
    expect((await api.getThread({ threadId: own.thread.id }, sam.options)).comments[0]).toMatchObject({
      authorType: "external",
      authorName: null,
      body: null,
      bodyText: "",
      mine: false
    })

    await api.removePerson({ id: "sam@client.example" })
    expect(await rows("globex")).not.toMatch(/sam@client|Sam Reyes|Words/)
  })

  it("goes 90 comments at a time, and works for a guest and outside organizations", async () => {
    const { app, api } = await shared()
    const page = { subjectType: "page", subjectId: "about" } as const
    const author = { type: "guest", name: "Kim", id: "0123456789abcdef" } as const
    const { thread } = await api.createThread({ ...page, comment: { body: "One" } }, { author })
    for (let index = 0; index < 90; index += 1) {
      await api.reply({ threadId: thread.id, body: "More" }, { author })
    }
    const count = async () => app.db.count({ model: commentModel, where: [{ field: "authorName", value: "Kim" }] })
    expect(await api.removePerson({ id: author.id, orgId: "acme" })).toEqual({ done: true })
    expect(await count()).toBe(91)
    expect(await api.removePerson({ id: author.id, orgId: null })).toEqual({ done: false })
    expect(await count()).toBe(1)
    expect(await api.removePerson({ id: author.id, orgId: null })).toEqual({ done: true })
    expect(await count()).toBe(0)
  })

  it("takes the excerpts of their comments from the mentions feature", async () => {
    const { app, identity } = createTestApp({
      subjects,
      features: [comments(options), mentions({ sources: [commentMentions] })],
      users
    })
    const { thread } = await app.api.comments.createThread(
      { ...invoice, comment: { body: "Hi" } },
      { actor: identity.actor("bob") }
    )
    await app.api.comments.reply(
      { threadId: thread.id, body: `Hi ${mentionToken("ada")}` },
      { author: { type: "external", name: "Sam Reyes", id: "sam@client.example" } }
    )
    const listed = async () =>
      (await app.api.mentions.listMentions(undefined, { actor: identity.actor("ada") })).mentions.length
    expect(await listed()).toBe(1)
    await app.api.comments.removePerson({ id: "sam@client.example" })
    expect(await listed()).toBe(0)
  })
})
