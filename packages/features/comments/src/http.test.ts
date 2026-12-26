import { mentionToken } from "@better-apps/mentions"
import { describe, expect, it } from "vite-plus/test"
import { setup, visitorHeaders, whenShared, type UserId } from "../test/app.js"
import { ulid, type ShownComment, type ShownThread } from "./index.js"

const onInvoice = { subjectType: "invoice", subjectId: "inv-1" } as const
const anchor = { kind: "element", value: { selector: "#total" }, version: "v1" }

interface Answer {
  thread: ShownThread & { priority: string | null }
  comment: ShownComment & { source: string | null }
  comments: ShownComment[]
  threads: ShownThread[]
  cursor: string | null
  error: { code: string; message: string }
}

/** The test app, called only over HTTP. */
function calling(extra: Parameters<typeof setup>[0] = {}) {
  const app = setup(extra)
  const call = async (method: string, path: string, body?: unknown, userId: UserId | null = "bob") => {
    const response = await app.send(method, path, body, userId)
    const text = await response.text()
    return { response, status: response.status, json: (text === "" ? null : JSON.parse(text)) as Answer }
  }
  const start = async (body = "First") =>
    (await call("POST", "/threads", { ...onInvoice, comment: { body } })).json as Pick<Answer, "thread" | "comment">
  return { ...app, call, start }
}

describe("the addresses of threads", () => {
  it("create one with 201 and where it is, then read, change and delete it", async () => {
    const { call } = calling()
    const id = ulid()
    const created = await call("POST", "/threads", {
      ...onInvoice,
      id,
      anchor,
      additionalFields: { priority: "high" },
      comment: { id: ulid(), body: "Is this right?", additionalFields: { source: "email" } }
    })
    expect(created.status).toBe(201)
    expect(created.response.headers.get("location")).toBe(`/api/apps/comments/threads/${id}`)
    expect(created.json).toEqual({
      thread: expect.objectContaining({ id, priority: "high", anchor }),
      comment: expect.objectContaining({ threadId: id, source: "email" }),
      droppedMentions: []
    })

    const read = await call("GET", `/threads/${id}`)
    expect(read.status).toBe(200)
    expect(read.json).toEqual({
      thread: created.json.thread,
      comments: [created.json.comment],
      cursor: null,
      users: { bob: expect.objectContaining({ name: "Bob Babbage" }) },
      viewer: { author: { type: "user", userId: "bob" }, canComment: true, canModerate: false }
    })

    const changed = await call("PATCH", `/threads/${id}`, { additionalFields: { priority: "low" } })
    expect(changed.status).toBe(200)
    expect(changed.json).toEqual({ thread: { ...created.json.thread, priority: "low" } })

    const deleted = await call("DELETE", `/threads/${id}`, undefined, "ada")
    expect(deleted.status).toBe(204)
    expect(deleted.json).toBeNull()
    expect((await call("DELETE", `/threads/${id}`, undefined, "ada")).status).toBe(404)
  })

  it("move one, take it off its spot, resolve it and reopen it, always with the thread as the answer", async () => {
    const { call, start } = calling()
    const { thread } = await start()
    const steps = [
      ["PUT", "anchor", { anchor }, { anchor }],
      ["DELETE", "anchor", undefined, { anchor: null }],
      ["DELETE", "anchor", undefined, { anchor: null }],
      ["PUT", "resolution", {}, { status: "resolved", resolvedBy: "bob" }],
      ["PUT", "resolution", undefined, { status: "resolved" }],
      ["DELETE", "resolution", undefined, { status: "open", resolvedBy: null }]
    ] as const
    for (const [method, path, body, expected] of steps) {
      const { status, json } = await call(method, `/threads/${thread.id}/${path}`, body)
      expect(status).toBe(200)
      expect(json).toEqual({ thread: expect.objectContaining({ id: thread.id, ...expected }) })
    }
    // Taking a thread off its spot has a call of its own, so moving it needs somewhere to go.
    const nowhere = await call("PUT", `/threads/${thread.id}/anchor`, { anchor: null })
    expect(nowhere.status).toBe(400)
  })

  it("list a record's threads by what the address asks for", async () => {
    const { call, api, as } = calling()
    const at = (minute: number) => ({ ...as("bob"), createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)) })
    const old = await api.createThread(
      { ...onInvoice, additionalFields: { priority: "high" }, comment: { body: "Old" } },
      at(1)
    )
    const pinned = await api.createThread(
      { ...onInvoice, anchor: { kind: "element", value: { selector: "#a" } }, comment: { body: "Pinned" } },
      at(2)
    )
    await api.reply({ threadId: old.thread.id, body: "Bump" }, at(3))
    const list = async (query: string) => {
      const { json } = await call("GET", `/threads?subjectType=invoice&subjectId=inv-1${query}`)
      return { ids: json.threads.map((thread) => thread.id), cursor: json.cursor }
    }
    const [oldId, pinnedId] = [old.thread.id, pinned.thread.id]
    expect(await list("")).toEqual({ ids: [oldId, pinnedId], cursor: null })
    expect(await list("&sort=createdAt")).toEqual({ ids: [pinnedId, oldId], cursor: null })
    expect((await list("&hasAnchor=true")).ids).toEqual([pinnedId])
    expect((await list("&hasAnchor=false")).ids).toEqual([oldId])
    expect((await list("&anchorKind=element")).ids).toEqual([pinnedId])
    expect((await list(`&additionalFields=${encodeURIComponent('{"priority":"high"}')}`)).ids).toEqual([oldId])
    const first = await list("&limit=1")
    expect(first).toEqual({ ids: [oldId], cursor: expect.any(String) })
    expect(await list(`&limit=1&cursor=${encodeURIComponent(first.cursor ?? "")}`)).toEqual({
      ids: [pinnedId],
      cursor: null
    })
    for (const query of ["&sort=priority", "&hasAnchor=maybe", "&limit=0", "&order=created"]) {
      expect((await call("GET", `/threads?subjectType=invoice&subjectId=inv-1${query}`)).status).toBe(400)
    }
  })
})

describe("the addresses of comments", () => {
  it("add one with 201 and where it is, then read, change and delete it", async () => {
    const { call, start } = calling()
    const { thread, comment: first } = await start()
    const created = await call("POST", `/threads/${thread.id}/comments`, { body: "Second" }, "ada")
    expect(created.status).toBe(201)
    const path = `/comments/${created.json.comment.id}`
    expect(created.response.headers.get("location")).toBe(`/api/apps/comments${path}`)
    expect(created.json).toEqual({
      thread: expect.objectContaining({ id: thread.id, commentCount: 2 }),
      comment: expect.objectContaining({ body: "Second", authorId: "ada", mine: true }),
      droppedMentions: []
    })

    const listed = await call("GET", `/threads/${thread.id}/comments?limit=1`)
    expect(listed.json).toMatchObject({ comments: [{ id: first.id }], viewer: { canComment: true } })
    expect(listed.json).not.toHaveProperty("thread")
    const rest = await call(
      "GET",
      `/threads/${thread.id}/comments?limit=1&cursor=${encodeURIComponent(listed.json.cursor ?? "")}`
    )
    expect(rest.json).toMatchObject({ comments: [{ body: "Second" }], cursor: null })

    const read = await call("GET", path)
    expect(read.status).toBe(200)
    expect(read.json).toEqual({
      comment: { ...created.json.comment, mine: false },
      users: { ada: expect.objectContaining({ name: "Ada Lovelace" }) },
      viewer: expect.objectContaining({ canComment: true })
    })

    const edited = await call("PATCH", path, { body: "Second, edited" }, "ada")
    expect(edited.status).toBe(200)
    expect(edited.json).toEqual({
      comment: expect.objectContaining({ body: "Second, edited", format: "text" }),
      droppedMentions: []
    })

    const deleted = await call("DELETE", path, undefined, "ada")
    expect(deleted.status).toBe(200)
    expect(deleted.json).toEqual({
      comment: expect.objectContaining({ body: null, bodyText: "" }),
      threadDeleted: false
    })
    const refused = await call("PATCH", path, { body: "Back again" }, "ada")
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe("CONFLICT")
    expect((await call("GET", path)).json.comment).toMatchObject({ body: null })
  })

  it("count threads, and suggest people to mention in a thread or before there's one", async () => {
    const { call, start } = calling()
    const { thread } = await start(`Hi ${mentionToken("ada")}`)
    const counted = await call("GET", "/thread-counts?subjectType=invoice&subjectIds=inv-1&subjectIds=inv-globex")
    expect(counted.json).toEqual({ counts: { "inv-1": { open: 1, total: 1 }, "inv-globex": null } })
    const one = await call("GET", "/thread-counts?subjectType=invoice&subjectIds=inv-2")
    expect(one.json).toEqual({ counts: { "inv-2": { open: 0, total: 0 } } })
    expect((await call("GET", "/thread-counts?subjectType=invoice&subjectIds=inv-1&status=open")).status).toBe(400)

    // Nobody learns a colleague's email address by typing a letter.
    const users = [{ id: "sam", name: "Sam Staff", image: null }]
    expect((await call("GET", `/threads/${thread.id}/mention-suggestions?query=sam`)).json).toEqual({ users })
    expect((await call("GET", "/subjects/invoice/inv-1/mention-suggestions?query=sam")).json).toEqual({ users })
    expect((await call("GET", "/subjects/invoice/inv-locked/mention-suggestions?query=sam")).status).toBe(403)
  })
})

describe("what a call refuses", () => {
  it("is a field it doesn't have, wherever it's sent", async () => {
    const { call, start } = calling()
    const { thread, comment } = await start()
    const refused: [string, string, unknown?][] = [
      ["POST", "/threads", { ...onInvoice, body: "Hi" }],
      ["POST", "/threads", { ...onInvoice, comment: { body: "Hi", visibility: "staff" } }],
      ["POST", "/threads", { ...onInvoice, comment: { body: "Hi" }, orgId: "globex" }],
      ["GET", `/threads/${thread.id}?limit=5`],
      ["PATCH", `/threads/${thread.id}`, { status: "resolved" }],
      ["PATCH", `/comments/${comment.id}`, { format: "text" }],
      ["PATCH", `/comments/${comment.id}`, { body: "Hi", metadata: {} }],
      ["DELETE", `/comments/${comment.id}?force=true`],
      // The author has a header, so one in the body never counts.
      ["POST", `/threads/${thread.id}/comments`, { body: "Hi", author: { type: "user", userId: "bob" } }]
    ]
    for (const [method, path, body] of refused) {
      const { status, json } = await call(method, path, body)
      expect([method, path, status, json.error.code]).toEqual([method, path, 400, "INVALID_INPUT"])
    }
    expect((await call("POST", "/createThread", { ...onInvoice, comment: { body: "Hi" } })).status).toBe(404)
  })
})

describe("the Shown-Author header", () => {
  const link = [{ subjectId: "inv-1", metadata: { canComment: true } }]

  it("says who the page showed, with a name in any script", async () => {
    const { send, start } = calling(whenShared)
    const { thread } = await start()
    const visitor = visitorHeaders(link, "a")
    const read = await send("GET", `/threads/${thread.id}`, undefined, null, visitor)
    const { viewer } = (await read.json()) as { viewer: { author: { type: string; id: string } } }
    const shownAuthor = JSON.stringify({ ...viewer.author, name: "José 田中" }).replace(
      /[^\x20-\x7e]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
    )
    const path = `/threads/${thread.id}/comments`
    const answered = await send("POST", path, { body: "Yes" }, null, { ...visitor, "shown-author": shownAuthor })
    expect(answered.status).toBe(201)
    expect(((await answered.json()) as Answer).comment).toMatchObject({ authorType: "guest", authorName: "José 田中" })
    // A visitor who doesn't say who the page showed isn't guessed at.
    expect((await send("POST", path, { body: "Yes" }, null, visitor)).status).toBe(401)
  })

  it("refuses a write once someone else is there, on a call without a body too", async () => {
    const { send, start } = calling()
    const { thread } = await start()
    const bob = { "shown-author": JSON.stringify({ type: "user", userId: "bob" }) }
    const path = `/threads/${thread.id}`
    const refused = await send("DELETE", path, undefined, "ada", bob)
    expect(refused.status).toBe(409)
    expect((await send("PUT", `${path}/resolution`, undefined, "bob", bob)).status).toBe(200)
    expect((await send("DELETE", path, undefined, "ada", { "shown-author": "Ada" })).status).toBe(400)
  })
})
