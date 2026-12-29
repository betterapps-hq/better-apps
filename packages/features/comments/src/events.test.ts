import { describe, expect, it } from "vite-plus/test"
import { setup } from "../test/app.js"

const onInvoice = { subjectType: "invoice", subjectId: "inv-1" } as const

describe("a feature that hears every event", () => {
  /** What it has heard since the last time. */
  const heardBy = (t: ReturnType<typeof setup>) =>
    t.heard.splice(0).map(({ type, orgId, isRestricted }) => ({ type, orgId, isRestricted }))

  it("hears which organization a thread is in", async () => {
    const t = setup()
    const { thread } = await t.api.createThread({ ...onInvoice, comment: { body: "Hi" } }, t.as("bob"))
    await t.api.resolveThread({ threadId: thread.id }, t.as("bob"))
    await t.api.createThread({ subjectType: "page", subjectId: "home", comment: { body: "Hi" } }, t.as("bob"))
    expect(heardBy(t)).toEqual([
      { type: "thread.created", orgId: "acme", isRestricted: false },
      { type: "comment.created", orgId: "acme", isRestricted: false },
      { type: "thread.resolved", orgId: "acme", isRestricted: false },
      { type: "thread.created", orgId: null, isRestricted: false },
      { type: "comment.created", orgId: null, isRestricted: false }
    ])
  })

  it("hears that everything in a thread for staff is restricted, up to the change that opens it to everyone", async () => {
    const t = setup()
    const { thread } = await t.api.createThread(
      { ...onInvoice, visibility: "staff", metadata: { reason: "Fraud" }, comment: { body: "Look into this" } },
      t.as("ada")
    )
    expect(heardBy(t)).toEqual([
      { type: "thread.created", orgId: "acme", isRestricted: true },
      { type: "comment.created", orgId: "acme", isRestricted: true }
    ])

    // It still has what only staff could see until now.
    await t.api.updateThread({ threadId: thread.id, visibility: "default", metadata: null }, t.as("ada"))
    expect(t.heard[0]?.data).toMatchObject({ previous: { visibility: "staff", metadata: { reason: "Fraud" } } })
    expect(heardBy(t)).toEqual([{ type: "thread.updated", orgId: "acme", isRestricted: true }])

    await t.api.updateThread({ threadId: thread.id, metadata: { reason: "Solved" } }, t.as("ada"))
    await t.api.updateThread({ threadId: thread.id, visibility: "staff" }, t.as("ada"))
    await t.api.deleteThread({ threadId: thread.id }, t.as("ada"))
    expect(heardBy(t)).toEqual([
      { type: "thread.updated", orgId: "acme", isRestricted: false },
      { type: "thread.updated", orgId: "acme", isRestricted: true },
      { type: "thread.deleted", orgId: "acme", isRestricted: true }
    ])
  })

  it("hears which record it's about, also once that's all there is", async () => {
    const t = setup()
    const { thread, comment } = await t.api.createThread({ ...onInvoice, comment: { body: "Hi" } }, t.as("bob"))
    await t.api.editComment({ commentId: comment.id, body: "Hello" }, t.as("bob"))
    await t.api.deleteThread({ threadId: thread.id }, t.as("ada"))
    expect(t.heard.map(({ type, subjects }) => [type, subjects])).toEqual(
      ["thread.created", "comment.created", "comment.edited", "thread.deleted"].map((type) => [type, [onInvoice]])
    )
  })

  it("hears that a thread is restricted when the app says so of its record", async () => {
    const t = setup()
    await t.api.createThread(
      { subjectType: "invoice", subjectId: "inv-salaries", comment: { body: "Too high" } },
      t.as("bob")
    )
    expect(heardBy(t)).toEqual([
      { type: "thread.created", orgId: "acme", isRestricted: true },
      { type: "comment.created", orgId: "acme", isRestricted: true }
    ])
  })

  it("never hears what a comment said before, nor where a thread came from", async () => {
    const t = setup()
    const { thread, comment } = await t.api.createThread({ ...onInvoice, comment: { body: "hunter2" } }, t.as("bob"))
    const second = await t.api.reply({ threadId: thread.id, body: "hunter3" }, t.as("bob"))
    await t.api.editComment({ commentId: comment.id, body: "Sorry" }, t.as("bob"))
    await t.api.deleteComment({ commentId: second.comment.id }, t.as("bob"))
    await t.api.moveSubject({ ...onInvoice, toOrgId: "globex" })
    const dataOf = (type: string) => t.heard.find((event) => event.type === type)?.data
    const about = new Set(["comment", "orgId", "subjectId", "subjectType", "thread"])
    expect(new Set(Object.keys(dataOf("comment.edited") as object))).toEqual(about)
    expect(new Set(Object.keys(dataOf("comment.deleted") as object))).toEqual(about)
    expect(JSON.stringify([dataOf("comment.edited"), dataOf("comment.deleted")])).not.toContain("hunter")
    expect(dataOf("thread.moved")).toMatchObject({ orgId: "globex", commentIds: expect.any(Array) })
    expect(dataOf("thread.moved")).not.toHaveProperty("fromOrgId")
    // Somebody who listens for one by name still gets it all.
    expect(t.events("comment.deleted")[0]?.data).toMatchObject({ previousText: "hunter3" })
  })

  it("has an example of each", () => {
    const without = Object.entries(setup().feature.events).filter(([, event]) => event.getOrgId && !event.example)
    expect(without).toEqual([])
  })
})
