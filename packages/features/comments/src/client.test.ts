// @vitest-environment happy-dom
import { mentionToken } from "@better-apps/mentions"
import type { BetterAppsEvent } from "better-apps"
import { BetterAppsClientError, createBetterAppsClient } from "better-apps/client"
import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { setup } from "../test/app"
import { browser } from "../test/browser"
import { countKey, createCommentsClient, listKey, type CommentsState } from "./client"
import { exampleThread } from "./examples"
import { commentsHttp } from "./http"
import { createCommentsRepository } from "./query"

const onInvoice = { subjectType: "invoice", subjectId: "inv-1" } as const
const seed = { author: { type: "system", name: "Seed" } } as const
const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 0, minutes))
const ids = (state: CommentsState, key = listKey(onInvoice)) => state.lists[key]?.ids ?? []

describe("loading", () => {
  it("keeps both loaded pages across edits, insertions, deletions and a repository refresh", async () => {
    const { api, as, client, comments } = browser("ada")
    for (let i = 0; i < 21; i++) {
      await api.createThread({ ...onInvoice, comment: { text: String(i) } }, { ...as("bob"), createdAt: at(i) })
    }
    const repository = createCommentsRepository()
    const { listThreads, resolveThread } = repository.endpoints
    await comments.loadThreads(onInvoice)
    await comments.loadMoreThreads(onInvoice)
    const loaded = await listThreads.run(client, onInvoice)
    expect(loaded.pages).toHaveLength(2)
    const last = loaded.pages[1]?.threads[0]
    expect.assert(last)
    await resolveThread.run(client, { threadId: last.id })
    const edited = await listThreads.run(client, onInvoice)
    expect(edited.pageParams).toEqual(loaded.pageParams)
    expect(edited.pages[1]?.threads).toMatchObject([{ id: last.id, status: "resolved" }])
    const added = await comments.createThread({ ...onInvoice, comment: { text: "New" } })
    const inserted = await listThreads.run(client, onInvoice)
    expect(inserted.pageParams).toEqual(loaded.pageParams)
    expect(inserted.pages[0]?.threads[0]?.id).toBe(added.thread.id)
    await comments.deleteThread({ threadId: added.thread.id })
    expect((await listThreads.run(client, onInvoice)).pageParams).toEqual(loaded.pageParams)
    await repository.refresh(client)
    const refreshed = await listThreads.run(client, onInvoice)
    expect(refreshed.pages.flatMap((page) => page.threads)).toHaveLength(21)
  })

  it("does not send a reply as a different viewer discovered while loading its thread", async () => {
    const { api, as, client, comments, become, requests } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("bob"))
    await comments.loadThreads({ ...onInvoice, subjectId: "inv-2" })
    become({ userId: "ada" })
    const { reply } = createCommentsRepository().endpoints
    await expect(reply.run(client, { threadId: thread.id, text: "From Bob" })).rejects.toMatchObject({
      name: "AbortError"
    })
    expect(requests.every((request) => request.startsWith("GET"))).toBe(true)
  })

  it("resolves a thread from its id alone and reuses the loaded thread for later writes", async () => {
    const { api, as, client, requests } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("bob"))
    const { resolveThread, reopenThread } = createCommentsRepository().endpoints
    const target = { threadId: thread.id }
    await expect(resolveThread.run(client, target)).resolves.toMatchObject({ status: "resolved" })
    await expect(reopenThread.run(client, target)).resolves.toMatchObject({ status: "open" })
    expect(requests.filter((request) => request.startsWith("GET"))).toEqual([`GET /threads/${thread.id}`])
  })

  it("shows the latest thread when the list and detail refresh independently", async () => {
    const { comments, api, as } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("ada"))
    const target = { threadId: thread.id }
    const status = () => comments.store.getSnapshot().threads[thread.id]?.status
    await comments.loadThreads(onInvoice)
    await comments.loadThread(thread.id)
    await api.resolveThread(target, as("ada"))
    await comments.loadThreads(onInvoice)
    expect(status()).toBe("resolved")
    await api.reopenThread(target, as("ada"))
    await comments.loadThread(thread.id)
    expect(status()).toBe("open")
  })

  it("exposes next-page failures without losing comments and clears the error on retry", async () => {
    const { client, api, as } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("ada"))
    for (let i = 0; i < 20; i++) {
      await api.reply({ threadId: thread.id, text: String(i) }, as("bob"))
    }
    const call = vi.fn<typeof client.$call>(client.$call)
    const comments = createCommentsClient({ ...client, $call: call })
    const read = () => comments.store.getSnapshot().threadComments[thread.id]
    await comments.loadThread(thread.id)
    const first = read()
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status: 503 })
    call.mockRejectedValueOnce(error)
    await expect(comments.loadMoreComments(thread.id)).rejects.toBe(error)
    expect(read()).toMatchObject({ state: "error", error, ids: first?.ids, cursor: first?.cursor })
    await comments.loadMoreComments(thread.id)
    expect(read()).toMatchObject({ state: "ready", error: null, cursor: null })
    expect(read()?.ids).toHaveLength(21)
  })

  it.each([401, 403, 503])("keeps previously loaded records only for temporary failures (%i)", async (status) => {
    const { client, api, as } = browser()
    await api.createThread({ ...onInvoice, comment: { text: "Private" } }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const comments = createCommentsClient({ ...client, $call: call })
    await comments.loadThreads(onInvoice)
    const records = () => ids(comments.store.getSnapshot())
    expect(records()).toHaveLength(1)
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(comments.loadThreads(onInvoice)).rejects.toBe(error)
    expect(records()).toHaveLength(status === 503 ? 1 : 0)
  })

  it.each([401, 403, 404, 503])(
    "preserves replies across a temporary failure and retries after HTTP %i",
    async (status) => {
      const { client, api, as } = browser()
      const { thread } = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("ada"))
      const call = vi.fn<typeof client.$call>(client.$call)
      const comments = createCommentsClient({ ...client, $call: call })
      const messages = () => comments.store.getSnapshot().threadComments[thread.id]?.ids ?? []
      await comments.loadThread(thread.id)
      expect(messages()).toHaveLength(1)
      const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
      call.mockRejectedValueOnce(error)
      await expect(comments.loadThread(thread.id)).rejects.toBe(error)
      expect(messages()).toHaveLength(status === 503 ? 1 : 0)
      await comments.loadThread(thread.id)
      expect(messages()).toHaveLength(1)
    }
  )

  it("drops all filters, thread details and counts for a refused subject", async () => {
    const { client, api, as } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hidden" } }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const comments = createCommentsClient({ ...client, $call: call })
    await comments.loadThreads(onInvoice, { status: "open" })
    await comments.loadThread(thread.id)
    await comments.loadCounts("invoice", ["inv-1"])
    const error = new BetterAppsClientError("FORBIDDEN", "", { status: 403 })
    call.mockRejectedValueOnce(error)
    await expect(comments.loadThreads(onInvoice)).rejects.toBe(error)
    const state = comments.store.getSnapshot()
    expect(state.threads).toEqual({})
    expect(state.comments).toEqual({})
    expect(ids(state, listKey(onInvoice, { status: "open" }))).toEqual([])
    expect(state.counts[countKey("invoice", "inv-1")]?.total ?? 0).toBe(0)
  })

  it.each(["subject", "thread"])("discards a pending reply when its %s is refused", async (scope) => {
    const { client, api, as } = browser("ada")
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hidden" } }, as("ada"))
    const other = { ...onInvoice, subjectId: "inv-2" }
    const call = vi.fn<typeof client.$call>(client.$call)
    const comments = createCommentsClient({ ...client, $call: call })
    await comments.loadThreads(onInvoice)
    await comments.loadThread(thread.id)
    await comments.loadThreads(other)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const delayed: typeof client.$call = async (...args) => {
      await gate
      return client.$call(...args)
    }
    call.mockImplementationOnce(delayed).mockImplementationOnce(delayed)
    const replying = comments.reply({ threadId: thread.id, text: "Pending" })
    const creating = comments.createThread({ ...other, comment: { text: "Visible" } })
    const error = new BetterAppsClientError("FORBIDDEN", "", { status: 403 })
    call.mockRejectedValueOnce(error)
    await expect(scope === "subject" ? comments.loadThreads(onInvoice) : comments.loadThread(thread.id)).rejects.toBe(
      error
    )
    const refused = comments.store.getSnapshot()
    release()
    const [reply, created] = await Promise.all([replying, creating])
    for (const state of [refused, comments.store.getSnapshot()]) {
      expect(state.threads[thread.id]).toBeUndefined()
      expect(state.comments[reply.comment.id]).toBeUndefined()
      expect(state.pending[reply.comment.id]).toBeUndefined()
      expect(ids(state)).toEqual([])
      expect(ids(state, listKey(other))).toEqual([created.thread.id])
    }
  })

  async function refusedDuringLoad(scenario: "known thread" | "first load" | "counts") {
    const { client, api, as } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hidden" } }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const comments = createCommentsClient({ ...client, $call: call })
    if (scenario === "known thread") {
      await comments.loadThreads(onInvoice)
    }
    const snapshot = await client.$call("comments", "getThread", { threadId: thread.id })
    let release!: () => void
    call.mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve(snapshot)
      })
    )
    const loading = comments.loadThread(thread.id)
    const error = new BetterAppsClientError("FORBIDDEN", "", { status: 403 })
    call.mockRejectedValueOnce(error)
    const denied = scenario === "counts" ? comments.loadCounts("invoice", ["inv-1"]) : comments.loadThreads(onInvoice)
    await expect(denied).rejects.toBe(error)
    const finish = async () => {
      release()
      await loading
      return comments.store.getSnapshot()
    }
    return { comments, thread, error, finish }
  }

  it.each(["known thread", "first load", "counts"] as const)(
    "settles a thread load after a subject refusal (%s)",
    async (scenario) => {
      const { thread, error, finish } = await refusedDuringLoad(scenario)
      const state = await finish()
      expect(state.threads).toEqual({})
      expect(state.users).toEqual({})
      expect(state.threadComments[thread.id]).toEqual({ ids: [], cursor: null, state: "error", error, viewer: null })
    }
  )

  it("keeps a successful retry when the refused load finishes last", async () => {
    const { comments, thread, finish } = await refusedDuringLoad("first load")
    await comments.loadThread(thread.id)
    const state = await finish()
    expect(state.threadComments[thread.id]).toMatchObject({ state: "ready", error: null })
    expect(state.threads[thread.id]?.id).toBe(thread.id)
  })

  it("keeps counts from successful pages when a different batch is forbidden", async () => {
    const { client } = browser()
    const call = vi.fn<typeof client.$call>(client.$call)
    const comments = createCommentsClient({ ...client, $call: call })
    const denied = new BetterAppsClientError("FORBIDDEN", "", { status: 403 })
    const counts = Object.fromEntries(
      ["first", ...Array.from({ length: 49 }, (_, i) => String(i))].map((id) => [id, { open: 1, total: 2 }])
    )
    call.mockResolvedValueOnce({ counts }).mockRejectedValueOnce(denied)
    await expect(
      comments.loadCounts("invoice", ["first", ...Array.from({ length: 50 }, (_, i) => String(i))])
    ).rejects.toBe(denied)
    expect(comments.store.getSnapshot().counts[countKey("invoice", "first")]).toEqual({
      open: 1,
      total: 2,
      state: "ready"
    })
  })

  it("loads lists a page at a time, with dates and the users they name", async () => {
    const { api, as, comments } = browser()
    for (const minute of [1, 2, 3]) {
      await api.createThread(
        { ...onInvoice, comment: { text: `At ${minute}` } },
        { ...as("ada"), createdAt: at(minute) }
      )
    }
    await comments.loadThreads(onInvoice, { sort: "createdAt" })
    const key = listKey(onInvoice, { sort: "createdAt" })
    let state = comments.store.getSnapshot()
    expect(state.lists[key]).toMatchObject({ state: "ready", ids: expect.any(Array), cursor: null })
    const [newest] = ids(state, key).map((id) => state.threads[id])
    expect(newest?.createdAt).toEqual(at(3))
    expect(state.users.ada?.name).toBe("Ada Lovelace")

    await comments.loadThreads(onInvoice)
    const page = await api.listThreads({ ...onInvoice, limit: 2 }, as("bob"))
    expect(page.cursor).not.toBeNull()
    state = comments.store.getSnapshot()
    expect(ids(state)).toHaveLength(3)
    await comments.loadMoreThreads(onInvoice)
    expect(ids(comments.store.getSnapshot())).toHaveLength(3)
  })

  it("loads a thread's comments and pages through them", async () => {
    const { api, as, comments, requests } = browser()
    const { thread } = await api.createThread(
      { ...onInvoice, comment: { text: "One" } },
      { ...as("bob"), createdAt: at(1) }
    )
    for (let minute = 2; minute <= 22; minute += 1) {
      await api.reply({ threadId: thread.id, text: `#${minute}` }, { ...as("ada"), createdAt: at(minute) })
    }
    await comments.loadThread(thread.id)
    expect(comments.store.getSnapshot().threadComments[thread.id]).toMatchObject({
      state: "ready",
      cursor: expect.any(String)
    })
    await comments.loadMoreComments(thread.id)
    const loaded = comments.store.getSnapshot().threadComments[thread.id]
    expect(loaded?.ids).toHaveLength(22)
    expect(loaded?.cursor).toBeNull()
    await comments.loadMoreComments(thread.id)
    expect(comments.store.getSnapshot().comments[loaded?.ids[0] ?? ""]?.createdAt).toEqual(at(1))
    // The first page comes with the thread, and only the rest is asked for after it.
    expect(requests).toEqual([`GET /threads/${thread.id}`, `GET /threads/${thread.id}/comments`])
    expect(comments.store.getSnapshot().threads[thread.id]?.commentCount).toBe(22)
  })

  it.each([403, 404])("removes older comment pages too when a refreshed thread is refused (%i)", async (status) => {
    const { api, as, client } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Private" } }, as("ada"))
    const other = await api.createThread({ ...onInvoice, comment: { text: "Visible" } }, as("bob"))
    for (let i = 1; i <= 20; i += 1) {
      await api.reply({ threadId: thread.id, text: `Private reply ${i}` }, as("ada"))
    }
    const call = vi.fn<typeof client.$call>(client.$call)
    const comments = createCommentsClient({ ...client, $call: call })
    await comments.loadThread(other.thread.id)
    await comments.loadThread(thread.id)
    await comments.loadMoreComments(thread.id)
    expect(comments.store.getSnapshot().threadComments[thread.id]?.ids).toHaveLength(21)
    await comments.loadThread(thread.id)
    expect(comments.store.getSnapshot().threadComments[thread.id]?.ids).toHaveLength(20)
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(comments.loadThread(thread.id)).rejects.toBe(error)
    expect(Object.keys(comments.store.getSnapshot().comments)).toEqual([other.comment.id])
    expect(Object.keys(comments.dehydrate().comments)).toEqual([other.comment.id])
  })

  it("counts records with long ids in as many calls as their addresses need", async () => {
    const { api, as, comments, requests } = browser()
    await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("bob"))
    const long = Array.from({ length: 49 }, (_, index) => `${"é".repeat(60)}-${index}`)
    await comments.loadCounts("page", long)
    expect(requests.length).toBeGreaterThan(1)
    const { counts } = comments.store.getSnapshot()
    expect(long.map((subjectId) => counts[countKey("page", subjectId)]?.state)).toEqual(long.map(() => "ready"))
  })

  it("records load errors on the list or thread, and rethrows them", async () => {
    const { comments } = browser("gus")
    await expect(comments.loadThreads(onInvoice)).rejects.toMatchObject({ code: "NOT_FOUND" })
    expect(comments.store.getSnapshot().lists[listKey(onInvoice)]).toMatchObject({
      state: "error",
      error: { code: "NOT_FOUND" }
    })
    await expect(comments.loadThread("missing")).rejects.toMatchObject({ code: "NOT_FOUND" })
    expect(comments.store.getSnapshot().threadComments.missing?.state).toBe("error")
    await comments.loadMoreThreads({ subjectType: "invoice", subjectId: "never-loaded" })
  })

  it("counts many subjects, 50 per call, and one the viewer can't see as zero", async () => {
    const { api, as, comments, requests } = browser()
    await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("bob"))
    const subjectIds = ["inv-1", ...Array.from({ length: 58 }, (_, index) => `x-${index}`), "inv-globex", "inv-1"]
    await comments.loadCounts("invoice", subjectIds)
    expect(requests.filter((request) => request === "GET /thread-counts")).toHaveLength(2)
    const { counts } = comments.store.getSnapshot()
    expect(counts[countKey("invoice", "inv-1")]).toEqual({ open: 1, total: 1, state: "ready" })
    expect(counts[countKey("invoice", "x-57")]).toEqual({ open: 0, total: 0, state: "ready" })
    expect(counts[countKey("invoice", "inv-globex")]).toEqual({ open: 0, total: 0, state: "ready" })
  })
})

describe("optimistic writes", () => {
  it("does not send a draft if the viewer resets as soon as its preview appears", async () => {
    const { comments, requests } = browser()
    const stop = comments.store.subscribe(() => {
      if (Object.keys(comments.store.getSnapshot().pending).length) {
        stop()
        comments.reset()
      }
    })
    await expect(comments.createThread({ ...onInvoice, comment: { text: "Private draft" } })).rejects.toMatchObject({
      code: "ABORTED"
    })
    expect(requests).toEqual([])
    expect(comments.store.getSnapshot().pending).toEqual({})
  })

  it("shows a new thread at once under its final id, then the server's version", async () => {
    const { comments } = browser()
    await comments.loadThreads(onInvoice)
    await comments.loadCounts("invoice", ["inv-1"])
    const writing = comments.createThread({ ...onInvoice, comment: { text: `Check ${mentionToken("ada")}` } })
    let state = comments.store.getSnapshot()
    const [id] = ids(state)
    expect(state.threads[id ?? ""]).toMatchObject({ createdBy: null, commentCount: 1 })
    expect(state.pending[id ?? ""]).toBe(true)
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 1, total: 1 })
    const { thread, comment } = await writing
    state = comments.store.getSnapshot()
    expect(thread.id).toBe(id)
    expect(state.threads[thread.id]).toMatchObject({ createdBy: "bob", orgId: "acme" })
    expect(state.comments[comment.id]).toMatchObject({ authorId: "bob", text: `Check ${mentionToken("ada")}` })
    expect(state.pending).toEqual({})
  })

  it("rolls a refused write back and rethrows the server's error", async () => {
    const { comments } = browser()
    const subject = { subjectType: "invoice", subjectId: "inv-locked" } as const
    await comments.loadThreads(subject)
    const before = comments.store.getSnapshot()
    await expect(comments.createThread({ ...subject, comment: { text: "Hi" } })).rejects.toMatchObject({
      code: "FORBIDDEN",
      status: 403
    })
    expect(comments.store.getSnapshot()).toMatchObject({ threads: before.threads, lists: before.lists, pending: {} })
  })

  it("adds replies, reopening resolved threads and moving them up", async () => {
    const { api, as, comments } = browser()
    const old = await api.createThread({ ...onInvoice, comment: { text: "Old" } }, { ...as("bob"), createdAt: at(1) })
    await api.createThread({ ...onInvoice, comment: { text: "New" } }, { ...as("bob"), createdAt: at(2) })
    await api.resolveThread({ threadId: old.thread.id }, as("bob"))
    await comments.loadThreads(onInvoice)
    await comments.loadThreads(onInvoice, { status: "open" })
    await comments.loadThread(old.thread.id)
    await comments.loadCounts("invoice", ["inv-1"])
    expect(ids(comments.store.getSnapshot())[1]).toBe(old.thread.id)
    const { comment } = await comments.reply({ threadId: old.thread.id, text: "Not done" })
    const state = comments.store.getSnapshot()
    expect(ids(state)[0]).toBe(old.thread.id)
    expect(ids(state, listKey(onInvoice, { status: "open" }))).toContain(old.thread.id)
    expect(state.threads[old.thread.id]).toMatchObject({ status: "open", commentCount: 2 })
    expect(state.threadComments[old.thread.id]?.ids.at(-1)).toBe(comment.id)
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 2, total: 2 })
    await expect(comments.reply({ threadId: "unknown", text: "x" })).rejects.toThrow(
      "Load thread unknown before changing it."
    )
  })

  it("rolls back a refused reply", async () => {
    const { api, comments } = browser()
    const { thread } = await api.createThread(
      { subjectType: "invoice", subjectId: "inv-locked", comment: { text: "Locked" } },
      seed
    )
    await comments.loadThread(thread.id)
    await expect(comments.reply({ threadId: thread.id, text: "Hi" })).rejects.toMatchObject({ code: "FORBIDDEN" })
    expect(comments.store.getSnapshot().threads[thread.id]?.commentCount).toBe(1)
    expect(comments.store.getSnapshot().threadComments[thread.id]?.ids).toHaveLength(1)
  })

  it("edits, deletes, resolves, reopens, updates, moves and deletes threads", async () => {
    const { comments } = browser("ada")
    await comments.loadThreads(onInvoice)
    await comments.loadThreads(onInvoice, { status: "open" })
    await comments.loadCounts("invoice", ["inv-1"])
    const { thread, comment } = await comments.createThread({
      ...onInvoice,
      comment: { text: "First" },
      anchor: { kind: "element", value: { selector: "#a" } }
    })
    const second = await comments.reply({ threadId: thread.id, text: "Second" })
    expect((await comments.editComment({ commentId: comment.id, text: "Edited" })).comment.text).toBe("Edited")
    expect(comments.store.getSnapshot().comments[comment.id]?.editedAt).toBeInstanceOf(Date)
    expect(await comments.deleteComment({ commentId: second.comment.id })).toMatchObject({ threadDeleted: false })
    expect(comments.store.getSnapshot().threads[thread.id]?.commentCount).toBe(1)
    await comments.resolveThread({ threadId: thread.id })
    let state = comments.store.getSnapshot()
    expect(state.threads[thread.id]?.status).toBe("resolved")
    expect(ids(state, listKey(onInvoice, { status: "open" }))).not.toContain(thread.id)
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 0, total: 1 })
    await comments.reopenThread({ threadId: thread.id })
    expect(comments.store.getSnapshot().counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 1, total: 1 })
    expect(
      await comments.updateThread({ threadId: thread.id, additionalFields: { priority: "high" }, visibility: "staff" })
    ).toMatchObject({
      priority: "high",
      visibility: "staff"
    })
    expect(await comments.removeAnchor({ threadId: thread.id })).toMatchObject({ anchor: null })
    await comments.updateAnchor({
      threadId: thread.id,
      anchor: { kind: "element", value: { selector: "#b" }, version: "v2" }
    })
    await comments.deleteThread({ threadId: thread.id })
    state = comments.store.getSnapshot()
    expect(state.threads[thread.id]).toBeUndefined()
    expect(ids(state)).not.toContain(thread.id)
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 0, total: 0 })
  })

  it("drops a thread whose last comment is deleted", async () => {
    const { comments } = browser()
    await comments.loadThreads(onInvoice)
    const { thread, comment } = await comments.createThread({ ...onInvoice, comment: { text: "Only" } })
    expect(await comments.deleteComment({ commentId: comment.id })).toMatchObject({ threadDeleted: true })
    expect(comments.store.getSnapshot().threads[thread.id]).toBeUndefined()
    expect(ids(comments.store.getSnapshot())).toEqual([])
  })

  it("suggests mentions in a thread, or on a record before there's one", async () => {
    const { api, as, comments, requests } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("ada"))
    expect((await comments.suggestMentions({ ...onInvoice, query: "ada" })).map((user) => user.id)).toEqual(["ada"])
    const inThread = await comments.suggestMentions({ threadId: thread.id, query: "sam" })
    expect(inThread.map((user) => user.id)).toEqual(["sam"])
    expect(requests).toEqual([
      "GET /subjects/invoice/inv-1/mention-suggestions",
      `GET /threads/${thread.id}/mention-suggestions`
    ])
  })

  it("shows a comment's body at once, and has none once an edit leaves it out", async () => {
    const { api, as, comments } = browser("bob")
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("ada"))
    await comments.loadThread(thread.id)
    const body = { blocks: ["Bold claim"] }
    const replying = comments.reply({ threadId: thread.id, text: "Bold claim", body })
    const draft = Object.values(comments.store.getSnapshot().comments).find(({ text }) => text === "Bold claim")
    expect(draft?.body).toEqual(body)
    const { comment } = await replying
    expect(comment.body).toEqual(body)
    const editing = comments.editComment({ commentId: comment.id, text: "Bolder claim" })
    const shown = () => comments.store.getSnapshot().comments[comment.id]
    expect(shown()).toMatchObject({ text: "Bolder claim", body: null })
    await editing
    expect(shown()).toMatchObject({ text: "Bolder claim", body: null })
  })

  it("is done deleting a thread that someone else deleted first", async () => {
    const { api, as, comments } = browser("ada")
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("bob"))
    await comments.loadThreads(onInvoice)
    await api.deleteThread({ threadId: thread.id }, as("ada"))
    await comments.deleteThread({ threadId: thread.id })
    expect(ids(comments.store.getSnapshot())).toEqual([])
  })

  it("brings a thread back when its reader may not delete it", async () => {
    const { api, as, comments } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hi" } }, as("bob"))
    await comments.loadThreads(onInvoice)
    const deleting = comments.deleteThread({ threadId: thread.id })
    expect(ids(comments.store.getSnapshot())).toEqual([])
    await expect(deleting).rejects.toMatchObject({ code: "FORBIDDEN" })
    expect(ids(comments.store.getSnapshot())).toEqual([thread.id])
  })
})

describe("applyEvent", () => {
  it("keeps a live reply when a pending comment deletion succeeds", async () => {
    const { comments } = browser("ada")
    const { thread, comment } = await comments.createThread({ ...onInvoice, comment: { text: "First" } })
    const { thread: current } = await comments.reply({ threadId: thread.id, text: "Second" })
    const deleting = comments.deleteComment({ commentId: comment.id })
    const live = { ...current, commentCount: 3, metadata: { priority: "high" } }
    comments.applyEvent({
      id: "reply",
      type: "comment.created",
      thread: live,
      comment: { ...comment, id: "new", text: "Third" }
    })
    const snapshot = () => comments.store.getSnapshot().threads[thread.id]
    expect(snapshot()).toMatchObject({ commentCount: 2, metadata: live.metadata })
    await deleting
    expect(snapshot()).toMatchObject({ commentCount: 2, metadata: live.metadata })
    expect(comments.store.getSnapshot().comments.new?.text).toBe("Third")
  })
  it("keeps a live update to another thread when an optimistic change is refused", async () => {
    const client = createBetterAppsClient({
      http: { comments: commentsHttp },
      fetch: async () => Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 })
    })
    const comments = createCommentsClient(client)
    const first = { ...exampleThread, anchor: null }
    const other = { ...first, id: "other", metadata: { priority: "high" } }
    comments.applyEvent({ id: "one", type: "thread.updated", thread: first })
    comments.applyEvent({ id: "two", type: "thread.updated", thread: other })

    const resolving = comments.resolveThread({ threadId: first.id })
    expect(comments.store.getSnapshot().threads[first.id]?.status).toBe("resolved")
    comments.applyEvent({ id: "three", type: "thread.updated", thread: { ...other, metadata: { priority: "low" } } })
    expect(comments.store.getSnapshot().threads[other.id]?.metadata).toEqual({ priority: "low" })
    await expect(resolving).rejects.toMatchObject({ code: "FORBIDDEN" })

    const { threads } = comments.store.getSnapshot()
    expect(threads[first.id]?.status).toBe("open")
    expect(threads[other.id]?.metadata).toEqual({ priority: "low" })
  })

  it("keeps new list entries and their counts when a pending deletion fails", async () => {
    const { api, as, comments, identity, events } = browser()
    const original = await api.createThread({ ...onInvoice, comment: { text: "First" } }, as("bob"))
    await comments.loadThreads(onInvoice)
    await comments.loadCounts("invoice", ["inv-1"])
    const other = await api.createThread({ ...onInvoice, comment: { text: "Second" } }, as("ada"))
    const created = await api.toClientEvent({ event: events("thread.created").at(-1)!, viewer: identity.actor("bob") })
    const deleting = comments.deleteThread({ threadId: original.thread.id })
    comments.applyEvent(created!)
    expect(ids(comments.store.getSnapshot())).toEqual([other.thread.id])
    await expect(deleting).rejects.toMatchObject({ code: "FORBIDDEN" })
    const state = comments.store.getSnapshot()
    expect(ids(state)).toEqual([other.thread.id, original.thread.id])
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 2, total: 2 })
    expect(state.pending).toEqual({})
  })

  it("counts an optimistic thread only once if its live event arrives before confirmation", async () => {
    const { comments } = browser()
    await comments.loadThreads(onInvoice)
    await comments.loadCounts("invoice", ["inv-1"])
    const writing = comments.createThread({ ...onInvoice, comment: { text: "Hello" } })
    const draft = comments.store.getSnapshot()
    const thread = Object.values(draft.threads)[0]!
    const comment = Object.values(draft.comments)[0]!
    comments.applyEvent({ id: "echo", type: "thread.created", thread, comment })
    await writing
    const state = comments.store.getSnapshot()
    expect(ids(state)).toEqual([thread.id])
    expect(state.threadComments[thread.id]?.ids).toEqual([comment.id])
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 1, total: 1 })
  })

  it("applies live updates once, without duplicating what the client already has", async () => {
    const { api, as, identity, events, comments } = browser()
    await comments.loadThreads(onInvoice)
    await comments.loadCounts("invoice", ["inv-1"])
    const forBob = async (event: BetterAppsEvent | undefined) => {
      const client = await api.toClientEvent({ event: event as BetterAppsEvent, viewer: identity.actor("bob") })
      const json = JSON.stringify(client)
      return JSON.parse(json) as NonNullable<typeof client>
    }
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "From elsewhere" } }, as("ada"))
    const created = await forBob(events("thread.created")[0])
    comments.applyEvent(created)
    comments.applyEvent(created)
    let state = comments.store.getSnapshot()
    expect(ids(state)).toEqual([thread.id])
    expect(state.threads[thread.id]?.createdAt).toBeInstanceOf(Date)
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 1, total: 1 })

    await comments.loadThread(thread.id)
    const reply = await comments.reply({ threadId: thread.id, text: "Mine" })
    comments.applyEvent(await forBob(events("comment.created").at(-1)))
    expect(
      comments.store.getSnapshot().threadComments[thread.id]?.ids.filter((id) => id === reply.comment.id)
    ).toHaveLength(1)

    await api.resolveThread({ threadId: thread.id }, as("ada"))
    comments.applyEvent(await forBob(events("thread.resolved")[0]))
    state = comments.store.getSnapshot()
    expect(state.threads[thread.id]?.status).toBe("resolved")
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 0, total: 1 })

    await api.deleteThread({ threadId: thread.id }, as("ada"))
    comments.applyEvent(await forBob(events("thread.deleted")[0]))
    state = comments.store.getSnapshot()
    expect(state.threads[thread.id]).toBeUndefined()
    expect(state.counts[countKey("invoice", "inv-1")]).toMatchObject({ open: 0, total: 0 })
  })

  it("keeps a comment deleted when an edit of it arrives late", async () => {
    const { api, as, identity, events, comments } = browser()
    const { thread, comment } = await api.createThread({ ...onInvoice, comment: { text: "Draft" } }, as("bob"))
    await api.reply({ threadId: thread.id, text: "Noted" }, as("ada"))
    await comments.loadThread(thread.id)
    await api.editComment({ commentId: comment.id, text: "Final" }, as("bob"))
    await api.deleteComment({ commentId: comment.id }, as("bob"))
    for (const type of ["comment.deleted", "comment.edited"]) {
      const event = events(type)[0] as BetterAppsEvent
      const shown = await api.toClientEvent({ event, viewer: identity.actor("ada") })
      comments.applyEvent(shown as NonNullable<typeof shown>)
    }
    const state = comments.store.getSnapshot()
    expect(state.comments[comment.id]).toMatchObject({ body: null, deletedAt: expect.any(Date) })
    expect(state.threads[thread.id]?.commentCount).toBe(1)
  })
})

describe("createCommentsClient", () => {
  it("cancels requests made before it and ignores their answers", async () => {
    const { api, as, comments } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Before the switch" } }, as("bob"))
    const calls = [
      comments.loadThreads(onInvoice),
      comments.loadCounts("invoice", ["inv-1"]),
      comments.loadThread(thread.id),
      comments.createThread({ ...onInvoice, comment: { text: "Written before the switch" } }),
      comments.createThread({ subjectType: "invoice", subjectId: "inv-locked", comment: { text: "Refused" } })
    ]
    comments.reset()
    for (const call of calls) {
      await expect(call).rejects.toMatchObject({ code: "ABORTED" })
    }
    expect(comments.store.getSnapshot()).toEqual({
      threads: {},
      comments: {},
      threadComments: {},
      lists: {},
      counts: {},
      users: {},
      pending: {}
    })
  })

  it("never sends a write waiting on its headers as the next person", async () => {
    const { app, identity, api, as } = setup()
    let signedIn = (_userId: "ada" | "bob") => undefined as void
    const sent: string[] = []
    const client = createBetterAppsClient<typeof app>({
      baseURL: "https://app.test",
      http: { comments: commentsHttp },
      headers: () => new Promise((resolve) => (signedIn = (userId) => resolve(identity.headers(userId)))),
      fetch: (url, init) => {
        sent.push(url)
        return app.handler(new Request(url, init))
      }
    })
    const comments = createCommentsClient(client)
    const writing = comments.createThread({ ...onInvoice, comment: { text: "Bob's draft" } })
    comments.reset()
    signedIn("ada")
    await expect(writing).rejects.toMatchObject({ code: "ABORTED" })
    expect(sent).toEqual([])
    expect((await api.listThreads(onInvoice, as("ada"))).threads).toEqual([])
  })

  it("tells listeners, and drops mention searches it overtakes", async () => {
    const { comments } = browser()
    const heard: string[] = []
    const stop = comments.onReset(() => heard.push("reset"))
    const searching = comments.suggestMentions({ ...onInvoice, query: "ada" })
    comments.reset()
    expect(await searching).toEqual([])
    expect((await comments.suggestMentions({ ...onInvoice, query: "ada" })).map((user) => user.id)).toEqual(["ada"])
    stop()
    comments.reset()
    expect(heard).toEqual(["reset"])
  })
})

describe("dehydrate and hydrate", () => {
  it("carry a server render's loads to the browser as JSON", async () => {
    const { api, as, comments } = browser()
    const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Prefetched" } }, as("bob"))
    await comments.loadThreads(onInvoice)
    await comments.loadThread(thread.id)
    const json = JSON.stringify(comments.dehydrate())
    const snapshot = JSON.parse(json) as ReturnType<typeof comments.dehydrate>
    const fresh = createCommentsClient(createBetterAppsClient())
    fresh.hydrate(snapshot)
    const state = fresh.store.getSnapshot()
    expect(state.threads[thread.id]?.lastActivityAt).toBeInstanceOf(Date)
    expect(state.lists[listKey(onInvoice)]?.state).toBe("ready")
    expect(state.threadComments[thread.id]?.ids).toHaveLength(1)
    expect(Object.values(state.comments)[0]?.createdAt).toBeInstanceOf(Date)
  })

  it("carry only loaded counts", async () => {
    const { client, api, as } = browser()
    await api.createThread({ ...onInvoice, comment: { text: "Visible" } }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const comments = createCommentsClient({ ...client, $call: call })
    const ready = countKey("invoice", "inv-1")
    await comments.loadCounts("invoice", ["inv-1"])
    call.mockRejectedValueOnce(new Error("offline"))
    await expect(comments.loadCounts("invoice", ["inv-3"])).rejects.toThrow("offline")
    const pending = comments.loadCounts("invoice", ["inv-2"])
    const snapshot = comments.dehydrate()
    await pending
    expect(Object.keys(snapshot.counts)).toEqual([ready])
    const failed = { [countKey("invoice", "inv-4")]: { open: 0, total: 0, state: "error" as const } }
    const fresh = createCommentsClient(createBetterAppsClient())
    fresh.hydrate({ ...snapshot, counts: { ...snapshot.counts, ...failed } })
    expect(Object.keys(fresh.store.getSnapshot().counts)).toEqual([ready])
  })
})

describe("the browser client's types", () => {
  it("come from the app, and leave server-only actions out", () => {
    const { client } = browser()
    expectTypeOf(client.comments).toHaveProperty("createThread")
    expectTypeOf(client.comments).not.toHaveProperty("removeSubject")
    expectTypeOf(client.comments).not.toHaveProperty("toClientEvent")
    type Input = Parameters<typeof client.comments.createThread>[0]
    expectTypeOf<Input["subjectType"]>().toEqualTypeOf<"invoice" | "page">()
  })
})

it("shares thread reads with the repository and commits replies into the same cached thread", async () => {
  const { client, comments, api, as, requests } = browser()
  const { thread } = await api.createThread({ ...onInvoice, comment: { text: "Hello" } }, as("ada"))
  const { thread: detail } = createCommentsRepository().endpoints
  const input = { threadId: thread.id }
  await Promise.all([comments.loadThread(thread.id), detail.run(client, input)])
  expect(requests).toHaveLength(1)
  await comments.reply({ ...input, text: "Welcome" })
  const data = await detail.run(client, input)
  expect(data.comments.map((item) => item.text)).toEqual(["Hello", "Welcome"])
  expect(requests).toHaveLength(2)
})
