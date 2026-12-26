import type { Author, BetterAppsEvent } from "better-apps"
import { createBetterAppsClient } from "better-apps/client"
import { describe, expect, it } from "vite-plus/test"
import { whenShared, type TestShare, type UserId } from "../test/app.js"
import { browser } from "../test/browser.js"
import { createCommentsClient, listKey } from "./client.js"

const invoice = { subjectType: "invoice", subjectId: "inv-1" } as const
const other = { subjectType: "invoice", subjectId: "inv-2" } as const
const forAnyone: TestShare = { subjectId: "inv-1", metadata: { canComment: true } }
const forSam: TestShare = { ...forAnyone, person: { id: "sam@client.example", name: "Sam Reyes" } }
const forAnn: TestShare = { ...forAnyone, person: { id: "ann@client.example", name: "Ann Ito" } }
const guest = { shares: [forAnyone, { ...forAnyone, subjectId: "inv-2" }], guest: "a" }

/** A browser on an app where the test shares let people comment, with two threads of Ada's on an invoice. */
async function opened(userId: UserId | null = null) {
  const page = browser(userId, whenShared)
  const { api, as, comments } = page
  const first = await api.createThread({ ...invoice, comment: { body: "First" } }, as("ada"))
  const second = await api.createThread({ ...invoice, comment: { body: "Second" } }, as("ada"))
  page.clearEvents()
  const heard: string[] = []
  comments.onReset(() => heard.push("reset"))
  const listed = () => comments.store.getSnapshot().lists[listKey(invoice)]
  return { ...page, first: first.thread.id, second: second.thread.id, heard, listed }
}

describe("a guest", () => {
  it("is asked for a name once, and it stays with their next comments", async () => {
    const { comments, become, first, api, as, listed } = await opened()
    become(guest)
    await comments.loadThreads(invoice)
    await comments.loadThread(first)
    expect(listed()?.viewer).toMatchObject({ author: { type: "guest", name: "" }, canComment: true })

    const writing = comments.createThread({ ...invoice, comment: { body: "Hello" }, guestName: " Kim " })
    const draft = Object.values(comments.store.getSnapshot().comments).find((comment) => comment.body === "Hello")
    expect(draft).toMatchObject({ authorType: "guest", authorName: " Kim ", mine: true })
    const { thread, comment } = await writing
    expect(comment).toMatchObject({ authorType: "guest", authorName: "Kim", mine: true })
    expect(listed()?.viewer?.author).toMatchObject({ name: "Kim" })
    expect(comments.store.getSnapshot().threadComments[first]?.viewer?.author).toMatchObject({ name: "Kim" })
    expect(comments.store.getSnapshot().threadComments[thread.id]?.viewer?.canComment).toBe(true)

    await comments.reply({ threadId: first, body: "Again" })
    await comments.reply({ threadId: thread.id, body: "And here" })
    expect((await api.getThread({ threadId: first }, as("bob"))).comments[1]).toMatchObject({ authorName: "Kim" })
    // The name is still there after another read.
    await comments.loadThreads(invoice)
    expect(listed()?.viewer?.author).toMatchObject({ name: "Kim" })
  })

  it("comments by a name in any script", async () => {
    const { comments, become, first, api, as } = await opened()
    become(guest)
    await comments.loadThread(first)
    const { comment } = await comments.reply({ threadId: first, body: "Hola", guestName: "José 田中 🌱" })
    expect(comment.authorName).toBe("José 田中 🌱")
    await comments.editComment({ commentId: comment.id, body: "Hola a todos" })
    expect((await api.getThread({ threadId: first }, as("bob"))).comments[1]).toMatchObject({
      authorName: "José 田中 🌱",
      body: "Hola a todos"
    })
  })

  it("keeps the name they had when the server refuses a new one", async () => {
    const { comments, become, first } = await opened()
    become(guest)
    await comments.loadThread(first)
    await comments.reply({ threadId: first, body: "Hi", guestName: "Kim" })
    await expect(comments.reply({ threadId: first, body: "Hi", guestName: "x".repeat(101) })).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
    const { comment } = await comments.reply({ threadId: first, body: "Hi" })
    expect(comment.authorName).toBe("Kim")
  })

  it("keeps what the page loaded when they go from one record to another", async () => {
    const { comments, become, heard, first, api, as } = await opened()
    const elsewhere = await api.createThread({ ...other, comment: { body: "Elsewhere" } }, as("ada"))
    become(guest)
    await comments.loadThreads(invoice)
    await comments.loadThread(first)
    await comments.reply({ threadId: first, body: "Hi", guestName: "Kim" })
    await comments.loadThreads(other)
    await comments.loadThread(elsewhere.thread.id)
    const state = comments.store.getSnapshot()
    expect(heard).toEqual([])
    expect(state.lists[listKey(invoice)]?.ids).toContain(first)
    // They're another guest there, by the same name.
    const here = state.lists[listKey(invoice)]?.viewer?.author as { id: string }
    const there = state.lists[listKey(other)]?.viewer?.author as { id: string }
    expect(there).toMatchObject({ type: "guest", name: "Kim" })
    expect(there.id).not.toBe(here.id)
    // Each write still goes out as the guest its record showed.
    await comments.reply({ threadId: first, body: "Still here" })
    await comments.reply({ threadId: elsewhere.thread.id, body: "And there" })
  })

  it("keeps their name when a server render brings the next record, which can't know it", async () => {
    const { comments, become, heard, first, api, as, render } = await opened()
    const elsewhere = await api.createThread({ ...other, comment: { body: "Elsewhere" } }, as("ada"))
    become(guest)
    await comments.loadThreads(invoice)
    await comments.loadThread(first)
    await comments.reply({ threadId: first, body: "Hi", guestName: "Kim" })

    const rendered = render()
    await rendered.loadThreads(other)
    await rendered.loadThread(elsewhere.thread.id)
    await rendered.loadThreads(invoice)
    const snapshot = rendered.dehydrate()
    expect(snapshot.lists[listKey(other)]?.viewer?.author).toMatchObject({ type: "guest", name: "" })
    comments.hydrate(snapshot)

    const state = comments.store.getSnapshot()
    expect(heard).toEqual([])
    expect(state.lists[listKey(invoice)]?.viewer?.author).toMatchObject({ name: "Kim" })
    expect(state.lists[listKey(other)]?.viewer?.author).toMatchObject({ name: "Kim" })
    expect(state.threadComments[elsewhere.thread.id]?.viewer?.author).toMatchObject({ name: "Kim" })
    const { comment } = await comments.reply({ threadId: elsewhere.thread.id, body: "And there" })
    expect(comment.authorName).toBe("Kim")
  })

  it("keeps a name the server took while another comment was being refused", async () => {
    let refuse: (reason: Error) => void = () => undefined
    const refusal = new Promise<never>((_, reject) => (refuse = reject))
    // The hook may not be waiting for it yet when it's refused.
    refusal.catch(() => undefined)
    const { api, as, comments, become } = browser(null, {
      ...whenShared,
      hooks: { before: { reply: ({ input }) => (input.body === "Refuse this" ? refusal : input) } }
    })
    const { thread } = await api.createThread({ ...invoice, comment: { body: "First" } }, as("ada"))
    become(guest)
    await comments.loadThread(thread.id)
    const refused = comments.reply({ threadId: thread.id, body: "Refuse this" })
    await comments.reply({ threadId: thread.id, body: "Hi", guestName: "Kim" })
    refuse(new Error("No."))
    await expect(refused).rejects.toMatchObject({ code: "REJECTED_BY_HOOK" })
    const { threadComments } = comments.store.getSnapshot()
    expect(threadComments[thread.id]?.viewer?.author).toMatchObject({ name: "Kim" })
  })

  it("can start a thread on a page that loaded only another one", async () => {
    const { comments, become, first } = await opened()
    become(guest)
    await comments.loadThread(first)
    expect(comments.store.getSnapshot().threadComments[first]?.viewer?.canComment).toBe(true)
    const { comment } = await comments.createThread({ ...invoice, comment: { body: "New" }, guestName: "Kim" })
    expect(comment).toMatchObject({ authorType: "guest", authorName: "Kim" })
  })

  it("comments by the name in an author they pass, not the one they typed before", async () => {
    const { comments, become, first, listed } = await opened()
    become(guest)
    await comments.loadThreads(invoice)
    const author = { ...listed()?.viewer?.author, name: "Kim" } as Author
    expect((await comments.reply({ threadId: first, body: "Hi", author })).comment.authorName).toBe("Kim")
    await comments.reply({ threadId: first, body: "Hi", guestName: "Robin" })
    expect((await comments.reply({ threadId: first, body: "Hi", author })).comment.authorName).toBe("Kim")
    expect((await comments.createThread({ ...invoice, comment: { body: "Hi" }, author })).comment.authorName).toBe(
      "Kim"
    )
    const typed = await comments.createThread({ ...invoice, comment: { body: "Hi" }, author, guestName: "Lee" })
    expect(typed.comment.authorName).toBe("Lee")
  })

  it("can still change their comment and thread after its live events arrive", async () => {
    const { comments, become, events, api, first } = await opened()
    become(guest)
    await comments.loadThreads(invoice)
    await comments.loadThread(first)
    const { comment } = await comments.reply({ threadId: first, body: "Hi" })
    const request = new Request("https://app.test/", {
      headers: { "x-shares": JSON.stringify(guest.shares), cookie: `better-apps-guest=${"a".repeat(64)}` }
    })
    const event = await api.toClientEvent({
      event: events("comment.created")[0] as BetterAppsEvent,
      viewer: null,
      request
    })
    comments.applyEvent(event as NonNullable<typeof event>)
    expect(comments.store.getSnapshot().comments[comment.id]).toMatchObject({ mine: true, body: "Hi" })
    await comments.editComment({ commentId: comment.id, body: "Hi again" })
    await comments.resolveThread({ threadId: first })
    expect(comments.store.getSnapshot().threads[first]).toMatchObject({ resolvedByType: "guest" })
    await comments.deleteComment({ commentId: comment.id })
    const own = await comments.createThread({ ...invoice, comment: { body: "Mine" } })
    await comments.removeAnchor({ threadId: own.thread.id })
    await expect(comments.deleteThread({ threadId: own.thread.id })).rejects.toMatchObject({ code: "FORBIDDEN" })
  })
})

describe("a page someone left", () => {
  for (const [link, visitor] of [
    ["for anyone", guest],
    ["for Sam", { shares: [forSam] }]
  ] as const) {
    it(`never posts a member's words as someone else once their session ends, with a link ${link}`, async () => {
      const { comments, become, first, second, heard, listed } = await opened("bob")
      await comments.loadThreads(invoice)
      await comments.loadThread(first)
      expect(listed()?.viewer?.author).toEqual({ type: "user", userId: "bob" })
      become(visitor)
      const reply = async () => comments.reply({ threadId: first, body: "Typed as Bob" })
      await expect(reply()).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
      expect(heard).toEqual([])

      // Opening another thread shows who's there now, so the store lets go of what Bob could see.
      await comments.loadThread(second)
      expect(heard).toEqual(["reset"])
      const state = comments.store.getSnapshot()
      expect(Object.keys(state.threads)).toEqual([second])
      expect(state.lists).toEqual({})
      expect(state.threadComments[second]?.viewer?.author?.type).not.toBe("user")
      // A composer still open on the first thread sends what Bob typed as Bob.
      await expect(reply()).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
      await expect(comments.createThread({ ...invoice, comment: { body: "Typed as Bob" } })).rejects.toMatchObject({
        code: "UNAUTHENTICATED"
      })
      // Once the page has shown the thread to them, they write as themselves.
      await comments.loadThread(first)
      expect((await reply()).comment.authorType).not.toBe("user")
    })
  }

  it("never posts Ann's words as Sam, when both links were opened in two tabs", async () => {
    const { comments, become, first, heard } = await opened()
    become({ shares: [forAnn] })
    await comments.loadThread(first)
    become({ shares: [forAnn, forSam] })
    const reply = async () => comments.reply({ threadId: first, body: "From Ann" })
    await expect(reply()).rejects.toMatchObject({ code: "CONFLICT" })
    await comments.loadThreads(invoice)
    expect(heard).toEqual(["reset"])
    expect((await comments.reply({ threadId: first, body: "From Sam" })).comment.authorName).toBe("Sam Reyes")
  })

  it("loads for the next person when a user leaves, even on another record", async () => {
    const { comments, become, heard } = await opened("bob")
    await comments.loadThreads(invoice)
    become({ userId: "ada" })
    await comments.loadThreads(other)
    expect(heard).toEqual(["reset"])
    expect(Object.keys(comments.store.getSnapshot().lists)).toEqual([listKey(other)])
  })

  it("starts again from the first page when a later one shows someone else", async () => {
    const { comments, become, api, as, first, listed, heard } = await opened("bob")
    for (let index = 0; index < 20; index += 1) {
      await api.createThread({ ...invoice, comment: { body: `#${index}` } }, as("ada"))
    }
    for (let index = 0; index < 60; index += 1) {
      await api.reply({ threadId: first, body: `#${index}` }, as("ada"))
    }
    await comments.loadThreads(invoice)
    await comments.loadThread(first)
    expect(listed()?.cursor).not.toBeNull()
    become({ userId: "ada" })
    await comments.loadMoreThreads(invoice)
    expect(heard).toEqual(["reset"])
    expect(listed()).toMatchObject({ state: "ready", viewer: { author: { userId: "ada" }, canModerate: true } })
    expect(listed()?.ids).toHaveLength(20)

    await comments.loadThread(first)
    become({ userId: "bob" })
    await comments.loadMoreComments(first)
    expect(comments.store.getSnapshot().threadComments[first]?.ids).toHaveLength(50)
  })

  it("takes new threads from the next person once its thread loads again, on a page without a list", async () => {
    const { comments, become, first, second } = await opened()
    become(guest)
    await comments.loadThread(first)
    become({ userId: "ada" })
    // Another thread doesn't say who's at the composer the first one showed.
    await comments.loadThread(second)
    const start = async () => comments.createThread({ ...invoice, comment: { body: "New" } })
    await expect(start()).rejects.toMatchObject({ code: "CONFLICT" })
    await comments.loadThread(first)
    expect((await start()).comment).toMatchObject({ authorType: "user", authorId: "ada" })
  })

  it("forgets who was there once the app resets it", async () => {
    const { comments, become, first } = await opened("bob")
    await comments.loadThread(first)
    comments.reset()
    become({ userId: "ada" })
    // Ada's page asked for a reset, so this is Ada's own write.
    expect((await comments.createThread({ ...invoice, comment: { body: "From Ada" } })).thread.createdBy).toBe("ada")
    await expect(comments.reply({ threadId: first, body: "Hi" })).rejects.toThrow("Load thread")
  })

  it("lets go of what it holds when a server render was for someone else", async () => {
    const { comments, become, first, heard } = await opened("bob")
    await comments.loadThreads(invoice)
    await comments.loadThread(first)
    const forBob = comments.dehydrate()
    const page = createCommentsClient(createBetterAppsClient())
    page.hydrate(forBob)
    page.hydrate(forBob)
    expect(page.store.getSnapshot().lists[listKey(invoice)]?.viewer?.author).toEqual({ type: "user", userId: "bob" })
    become(guest)
    comments.reset()
    await comments.loadThread(first)
    expect(heard).toEqual(["reset"])
    page.hydrate(comments.dehydrate())
    expect(page.store.getSnapshot()).toMatchObject({ lists: {}, threads: {}, comments: {}, threadComments: {} })
    page.hydrate(comments.dehydrate())
    expect(page.store.getSnapshot().threadComments[first]?.viewer?.author?.type).toBe("guest")
  })

  it("lets a write name its own author", async () => {
    const { comments, become, first } = await opened("bob")
    await comments.loadThread(first)
    const author: Author = { type: "user", userId: "ada" }
    await expect(comments.reply({ threadId: first, body: "Hi", author })).rejects.toMatchObject({ code: "CONFLICT" })
    become({ userId: "ada" })
    expect((await comments.reply({ threadId: first, body: "Hi", author })).comment.authorId).toBe("ada")
  })
})

describe("a new thread on a page without a list", () => {
  it("says what its reader can do, once the server has it", async () => {
    const { comments, requests } = await opened("bob")
    const { thread } = await comments.createThread({ ...invoice, comment: { body: "New" } })
    const viewer = () => comments.store.getSnapshot().threadComments[thread.id]?.viewer
    // Longer than the default second, which can run out on a busy computer.
    await expect
      .poll(viewer, { timeout: 20_000 })
      .toMatchObject({ author: { type: "user", userId: "bob" }, canComment: true })
    expect(requests).toEqual(["POST /threads", `GET /threads/${thread.id}`])
  })

  it("isn't read again when a list already says", async () => {
    const { comments, requests } = await opened("bob")
    await comments.loadThreads(invoice)
    const { thread } = await comments.createThread({ ...invoice, comment: { body: "New" } })
    expect(comments.store.getSnapshot().threadComments[thread.id]?.viewer?.canComment).toBe(true)
    expect(requests).toEqual(["GET /threads", "POST /threads"])
  })
})
