import { createTestApp } from "@better-apps/testing"
import { defineFeature, type BetterAppsEvent, type Share } from "better-apps"
import { describe, expect, it, vi } from "vite-plus/test"
import { expectCode, setup, sharing, subjects, visiting } from "../test/app.js"
import { commentSubjectTypes, comments } from "./index.js"

// Gus's organization owns inv-globex; Bob, in another one, sees it only through a grant, such as a share link.
const shared = { subjectType: "invoice", subjectId: "inv-globex" } as const

async function seeded() {
  const app = setup()
  const { api, as } = app
  const open = await api.createThread({ ...shared, comment: { body: "Due Friday" } }, as("gus"))
  const staff = await api.createThread({ ...shared, comment: { body: "Margin notes" }, visibility: "staff" }, as("gus"))
  return { ...app, open, staff }
}

describe("comments a request's grant reaches", () => {
  it("can be read, as a signed-out reader reads them, but only the default ones", async () => {
    const { api, as, identity, open, staff } = await seeded()
    const bob = { ...as("bob"), request: sharing("inv-globex") }
    const page = await api.listThreads(shared, bob)
    expect(page.threads.map((thread) => thread.id)).toEqual([open.thread.id])
    expect(page.threads[0]).toMatchObject({ createdBy: null, metadata: null })
    expect(page.users).toEqual({})

    const read = await api.getThread({ threadId: open.thread.id }, bob)
    expect(read.comments[0]).toMatchObject({
      authorId: null,
      authorName: "Gus Globex",
      body: null,
      bodyText: "Due Friday"
    })
    await expectCode(api.getThread({ threadId: staff.thread.id }, bob), "NOT_FOUND")
    expect(await api.countThreads({ subjectType: "invoice", subjectIds: ["inv-globex"] }, bob)).toEqual({
      counts: { "inv-globex": { open: 1, total: 1 } }
    })

    const visitor = { actor: null, request: sharing("inv-globex") }
    expect((await api.listThreads(shared, visitor)).threads).toHaveLength(1)
    // Without the grant, nothing changes.
    await expectCode(api.listThreads(shared, as("bob")), "NOT_FOUND")
    await expectCode(api.listThreads(shared, { ...as("bob"), request: sharing("inv-1") }), "NOT_FOUND")
    await expectCode(api.listThreads(shared, { actor: null, request: sharing() }), "UNAUTHENTICATED")
    // A reader the app's rules allow keeps what they see, staff threads and names included.
    const gus = await api.listThreads(shared, { actor: identity.actor("gus"), request: sharing("inv-globex") })
    expect(gus.threads).toHaveLength(2)
    expect(gus.threads[0]?.createdBy).toBe("gus")
  })

  it("can't be written to without the app's say-so, even when `canComment` lets everyone", async () => {
    const { api, as, events } = setup({ subjects: { invoice: { canComment: () => true, canModerate: () => true } } })
    const open = await api.createThread({ ...shared, comment: { body: "Due Friday" } }, as("gus"))
    const bob = { ...as("bob"), request: sharing("inv-globex") }
    const before = events().length
    await expectCode(api.createThread({ ...shared, comment: { body: "Hi" } }, bob), "FORBIDDEN")
    await expectCode(api.reply({ threadId: open.thread.id, body: "Hi" }, bob), "FORBIDDEN")
    await expectCode(api.resolveThread({ threadId: open.thread.id }, bob), "FORBIDDEN")
    await expectCode(api.deleteComment({ commentId: open.comment.id }, bob), "FORBIDDEN")
    await expectCode(api.suggestMentions({ threadId: open.thread.id, query: "a" }, bob), "FORBIDDEN")
    // Without the share, the thread isn't there at all.
    await expectCode(api.reply({ threadId: open.thread.id, body: "Hi" }, as("bob")), "NOT_FOUND")
    const guest = { actor: null, request: visiting([{ subjectId: "inv-globex" }], "a") }
    const { viewer } = await api.listThreads(shared, guest)
    expect(viewer).toMatchObject({ author: { type: "guest" }, canComment: false, canModerate: false })
    await expectCode(api.reply({ threadId: open.thread.id, body: "Hi", author: viewer.author }, guest), "FORBIDDEN")
    const visitor = { actor: null, request: sharing("inv-globex") }
    await expectCode(api.reply({ threadId: open.thread.id, body: "Hi" }, visitor), "UNAUTHENTICATED")
    expect(events()).toHaveLength(before)
  })

  it("let the request see the threads and comments themselves, such as for their reactions", async () => {
    const { app, open, staff } = await seeded()
    const request = sharing("inv-globex")
    const thread = (id: string) => ({ subjectType: commentSubjectTypes.thread, subjectId: id })
    const comment = { subjectType: commentSubjectTypes.comment, subjectId: open.comment.id }
    expect(await app.subjects.canView(null, thread(open.thread.id), { request })).toBe(true)
    expect(await app.subjects.canView(null, comment, { request })).toBe(true)
    expect(await app.subjects.canView(null, thread(staff.thread.id), { request })).toBe(false)
    expect(await app.subjects.canView(null, thread(open.thread.id))).toBe(false)
    expect(await app.subjects.canView(null, thread(open.thread.id), { request: sharing("inv-1") })).toBe(false)
  })

  it("say who a thread and its comments were shared with, as for their record", async () => {
    const forSam: Share = { metadata: { plan: "gold" }, person: { id: "sam@client.example", name: "Sam Reyes" } }
    const forMembers: Share = { metadata: null, person: null }
    const seenBy = { gus: true }
    const { app, identity } = createTestApp({
      subjects: { invoice: { canView: ({ actor }) => Object.hasOwn(seenBy, actor.userId) } },
      features: [
        comments({ subjects: { invoice: { canComment: () => true, visibility: { staff: () => true } } } }),
        defineFeature({
          id: "shares",
          grants: {
            getShares: (checks) =>
              checks.map(({ actor, subjectType, request }) => {
                if (subjectType !== "invoice") {
                  return []
                }
                if (request.headers.has("x-sam")) {
                  return [forSam]
                }
                return actor ? [forMembers] : []
              })
          }
        })
      ],
      users: [{ id: "gus" }, { id: "bob" }]
    })
    const invoice = { subjectType: "invoice", subjectId: "inv-1" } as const
    const gus = { actor: identity.actor("gus") }
    const open = await app.api.comments.createThread({ ...invoice, comment: { body: "Due Friday" } }, gus)
    const staff = await app.api.comments.createThread(
      { ...invoice, comment: { body: "Margins" }, visibility: "staff" },
      gus
    )
    const thread = { subjectType: commentSubjectTypes.thread, subjectId: open.thread.id }
    const comment = { subjectType: commentSubjectTypes.comment, subjectId: open.comment.id }

    const sams = new Request("https://app.test/", { headers: { "x-sam": "1" } })
    const sam = { shares: [forSam], author: { type: "external", name: "Sam Reyes", id: "sam@client.example" } }
    expect(await app.subjects.getVisitor(thread, { actor: null, request: sams })).toEqual(sam)
    expect(await app.subjects.getVisitor(comment, { actor: null, request: sams })).toEqual(sam)
    const hidden = { subjectType: commentSubjectTypes.thread, subjectId: staff.thread.id }
    expect(await app.subjects.getVisitor(hidden, { actor: null, request: sams })).toEqual({ shares: [], author: null })

    // A share that depends on who's signed in reaches the thread for them, and for nobody else.
    const request = new Request("https://app.test/")
    expect(await app.subjects.canView(identity.actor("bob"), thread, { request })).toBe(true)
    expect(await app.subjects.canView(null, thread, { request })).toBe(false)
  })

  it("don't reach threads a record left behind in the organization it moved from", async () => {
    let owner = "globex"
    const { app, api, as } = setup({}, { invoice: { ...subjects.invoice, getOrgId: () => owner } })
    const { thread, comment } = await api.createThread({ ...shared, comment: { body: "Due Friday" } }, as("gus"))
    const refs = [
      { subjectType: commentSubjectTypes.thread, subjectId: thread.id },
      { subjectType: commentSubjectTypes.comment, subjectId: comment.id }
    ]
    const request = sharing("inv-globex")
    const seen = async () =>
      app.subjects.canViewMany([shared, ...refs].map((ref) => ({ actor: null, ...ref, request })))
    expect(await seen()).toEqual([true, true, true])
    owner = "acme"
    // The record is still shared, but its new organization never wrote those comments.
    expect(await seen()).toEqual([true, false, false])
  })

  it("reach a live viewer whose request carries the grant, as a signed-out reader sees them", async () => {
    const { api, identity, events } = await seeded()
    const created = events("comment.created")
    const event = created.find(
      (found) => (found.data as { thread: { visibility: string } }).thread.visibility === "default"
    )
    const viewer = identity.actor("bob")
    expect(await api.toClientEvent({ event: event as BetterAppsEvent, viewer })).toBeNull()
    expect(
      await api.toClientEvent({ event: event as BetterAppsEvent, viewer, request: sharing("inv-globex") })
    ).toMatchObject({ thread: { createdBy: null }, comment: { authorId: null, body: null, bodyText: "Due Friday" } })
    const hidden = created.find((found) => found !== event) as BetterAppsEvent
    expect(await api.toClientEvent({ event: hidden, viewer, request: sharing("inv-globex") })).toBeNull()
  })

  it("look up each record's organization once, however many of its comments are asked about", async () => {
    const getOrgId = vi.fn<typeof subjects.invoice.getOrgId>(subjects.invoice.getOrgId)
    const { app, api, as } = setup({}, { invoice: { ...subjects.invoice, getOrgId } })
    const { comment } = await api.createThread({ ...shared, comment: { body: "One" } }, as("gus"))
    const ids = [comment.id]
    for (const body of ["Two", "Three", "Four", "Five"]) {
      ids.push((await api.reply({ threadId: comment.threadId, body }, as("gus"))).comment.id)
    }
    getOrgId.mockClear()
    const request = sharing("inv-globex")
    const checks = ids.map((id) => ({ actor: null, subjectType: commentSubjectTypes.comment, subjectId: id, request }))
    expect(await app.subjects.canViewMany(checks)).toEqual([true, true, true, true, true])
    // Once for the app's rules and once for the grant, not once per comment.
    expect(getOrgId).toHaveBeenCalledTimes(2)
  })

  it("reach many live viewers at once, each by their own request", async () => {
    const { api, identity, events } = await seeded()
    const event = events("comment.created").find(
      (found) => (found.data as { thread: { visibility: string } }).thread.visibility === "default"
    ) as BetterAppsEvent
    const bob = identity.actor("bob")
    expect(
      await api.toClientEvents({
        event,
        viewers: [
          { actor: bob, request: sharing("inv-globex") },
          { actor: bob },
          { actor: null, request: sharing("inv-globex") },
          { actor: identity.actor("gus"), request: sharing("inv-globex") }
        ]
      })
    ).toEqual([
      expect.objectContaining({
        thread: expect.objectContaining({ createdBy: null }),
        comment: expect.objectContaining({ authorId: null })
      }),
      null,
      expect.objectContaining({ comment: expect.objectContaining({ authorId: null, bodyText: "Due Friday" }) }),
      expect.objectContaining({
        thread: expect.objectContaining({ createdBy: "gus" }),
        comment: expect.objectContaining({ authorId: "gus" })
      })
    ])
    expect(await api.toClientEvents({ event, viewers: [] })).toEqual([])
  })
})
