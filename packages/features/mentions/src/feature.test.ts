import { createTestApp } from "@better-apps/testing"
import type { TestUser } from "@better-apps/testing/identity"
import { defineEvent, defineFeature, getFeatureTables, setupFeature } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import {
  defineMentionSource,
  mentionModel,
  mentions,
  mentionToken,
  type Mention,
  type MentionPage,
  type MentionHandlers
} from "./index.js"

const users = [
  { id: "ada", name: "Ada Lovelace", orgId: "acme" },
  { id: "bob", name: "Bob Babbage", orgId: "acme" },
  { id: "gus", name: "Gus Globex", orgId: "globex" }
] as const satisfies readonly TestUser[]

interface NoteEvent {
  noteId: string
  boardId: string
  orgId: string
  authorId: string
  text: string
  userIds?: string[]
}

type NotesEventData = {
  "note.written": NoteEvent
  "note.edited": NoteEvent
  "note.deleted": NoteEvent
  "board.deleted": { boardId: string }
  "board.archived": { boardId: string }
  "user.removed": { userId: string }
}

/** Any of the notes' events, as a test sends it. */
type NotesEvent = {
  [Type in keyof NotesEventData]: { type: Type; data: NotesEventData[Type] }
}[keyof NotesEventData]

// Notes on boards. Anyone in a note's organization can see it, unless the note is hidden.
const hidden = new Set<string>()
const noteFeature = setupFeature({
  events: {
    "note.written": defineEvent<NoteEvent>(),
    "note.edited": defineEvent<NoteEvent>(),
    "note.deleted": defineEvent<NoteEvent>(),
    "board.deleted": defineEvent<{ boardId: string }>(),
    "board.archived": defineEvent<{ boardId: string }>(),
    "user.removed": defineEvent<{ userId: string }>()
  }
})
const notes = noteFeature.defineFeature({
  id: "notes",
  subjects: {
    note: {
      getOrgId: ({ subjectId }) => subjectId.split("/")[0] ?? null,
      canView: ({ actor, subjectId }) => !hidden.has(subjectId) && actor.orgId === subjectId.split("/")[0]
    }
  },
  actions: {
    emit: noteFeature.defineAction({
      serverOnly: true,
      handler: ({ input, emit }) => {
        const { type, data } = input as NotesEvent
        emit(type, data)
      }
    })
  }
})

const noteMentions = defineMentionSource({
  feature: "notes",
  subjectTypes: ["note"],
  events: {
    "note.written": ({ data }) => ({
      add: (data.userIds ?? []).map((userId) => ({
        userId,
        orgId: data.orgId,
        authorId: data.authorId,
        subjectType: "note",
        subjectId: data.noteId,
        groupId: data.boardId,
        excerpt: data.text
      }))
    }),
    "note.edited": ({ data }) => ({
      edit: [{ subjectType: "note", subjectId: data.noteId, keep: data.userIds ?? [], excerpt: data.text }]
    }),
    "note.deleted": ({ data }) => ({ remove: [{ subjectType: "note", subjectId: data.noteId }] }),
    "board.deleted": ({ data }) => ({ removeGroups: [data.boardId] }),
    "user.removed": ({ data }) => ({ removeUsers: [data.userId] }),
    "board.archived": () => null
  } satisfies MentionHandlers<NotesEventData>
})

// Lets a request see the notes its x-share header lists, the way a share link does.
const shares = defineFeature({
  id: "shares",
  grants: {
    getShares: (checks) =>
      checks.map(({ subjectType, subjectId, request }) =>
        subjectType === "note" && (request.headers.get("x-share") ?? "").split(",").includes(subjectId)
          ? [{ metadata: null, person: null }]
          : []
      )
  }
})

function setup() {
  hidden.clear()
  const { app, identity, database } = createTestApp({
    features: [notes, mentions({ sources: [noteMentions] }), shares],
    users
  })
  const emit = (type: string, data: unknown) => app.api.notes.emit({ type, data })
  const write = (noteId: string, text: string, userIds: string[], authorId = "bob") =>
    emit("note.written", { noteId, boardId: "acme/b1", orgId: "acme", authorId, text, userIds })
  const list = (userId: string, input?: { cursor?: string; limit?: number }) =>
    app.api.mentions.listMentions(input, { actor: identity.actor(userId) })
  const rows = () => app.db.findMany<Mention>({ model: mentionModel, sortBy: { field: "subjectId", direction: "asc" } })
  return { app, identity, database, emit, write, list, rows }
}

describe("mentions", () => {
  it("declares its table, with lookups by user, record, group and author", () => {
    const tables = getFeatureTables([mentions({ sources: [noteMentions] })])
    expect(tables[mentionModel]?.indexes?.map((index) => [index.fields[0], index.unique ?? false])).toEqual([
      ["userId", false],
      ["subjectType", true],
      ["feature", false],
      ["authorId", false]
    ])
  })

  it("records mentions from a source's events once, and lists them newest first with their users", async () => {
    const { write, list, rows } = setup()
    await write("acme/n1", `Hi ${mentionToken("ada")}`, ["ada"])
    await write("acme/n1", `Hi ${mentionToken("ada")}`, ["ada"])
    await write("acme/n2", `Also ${mentionToken("ada")} and ${mentionToken("gus")}`, ["ada"])
    expect(await rows()).toHaveLength(2)
    const page = await list("ada")
    expect(page.mentions.map((mention) => mention.subjectId)).toEqual(["acme/n2", "acme/n1"])
    expect(page.mentions[0]).toMatchObject({
      orgId: "acme",
      userId: "ada",
      authorId: "bob",
      feature: "notes",
      subjectType: "note",
      groupId: "acme/b1"
    })
    expect(Object.keys(page.users).sort()).toEqual(["ada", "bob", "gus"])
    expect((await list("bob")).mentions).toEqual([])
  })

  it("pages without skipping, and hides mentions the user can no longer see", async () => {
    const { write, list } = setup()
    for (const id of ["acme/n1", "acme/n2", "acme/n3"]) {
      await write(id, "x", ["ada"])
    }
    const first = await list("ada", { limit: 2 })
    expect(first.mentions).toHaveLength(2)
    const second = await list("ada", { limit: 2, cursor: first.cursor ?? undefined })
    expect(second).toMatchObject({ cursor: null })
    expect([...first.mentions, ...second.mentions].map((mention) => mention.subjectId).sort()).toEqual([
      "acme/n1",
      "acme/n2",
      "acme/n3"
    ])
    hidden.add("acme/n3")
    expect((await list("ada")).mentions.map((mention) => mention.subjectId).sort()).toEqual(["acme/n1", "acme/n2"])
  })

  it("fills its pages past the mentions someone can't see, and says nothing of those", async () => {
    const { app, list } = setup()
    // Fifty of the sixty are in notes that are hidden now, in between the others and after them.
    const all = Array.from({ length: 60 }, (_, index) => `acme/many-${String(index).padStart(2, "0")}`)
    await app.db.createMany({
      model: mentionModel,
      data: all.map((subjectId, index) => ({
        userId: "bob",
        orgId: "acme",
        feature: "notes",
        subjectType: "note",
        subjectId,
        authorId: "ada",
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 60 - index))
      }))
    })
    const isShown = (index: number) => index % 5 === 4 && index < 50
    all.filter((_, index) => !isShown(index)).forEach((subjectId) => hidden.add(subjectId))
    const shown = all.filter((_, index) => isShown(index))

    const whole = await list("bob")
    expect(whole.mentions.map(({ subjectId }) => subjectId)).toEqual(shown)
    expect(whole.cursor).toBeNull()

    const first = await list("bob", { limit: 5 })
    const second = await list("bob", { limit: 5, cursor: first.cursor ?? undefined })
    expect(first.mentions.map(({ subjectId }) => subjectId)).toEqual(shown.slice(0, 5))
    expect(second.mentions.map(({ subjectId }) => subjectId)).toEqual(shown.slice(5))
    // Ten hidden ones follow, and nobody who can't see them learns that.
    expect(second.cursor).toBeNull()
  })

  it("lists mentions in records a grant the request carries reaches, such as a share link", async () => {
    const { app, identity, write, list } = setup()
    await write("acme/n1", "x", ["ada"])
    await write("acme/n2", "x", ["ada"])
    hidden.add("acme/n1")
    hidden.add("acme/n2")
    const request = new Request("https://app.test/", { headers: { "x-share": "acme/n2" } })
    const page = await app.api.mentions.listMentions(undefined, { actor: identity.actor("ada"), request })
    expect(page.mentions.map((mention) => mention.subjectId)).toEqual(["acme/n2"])
    expect((await list("ada")).mentions).toEqual([])
  })

  it("lists only the organization the user is acting in", async () => {
    const { emit, list } = setup()
    await emit("note.written", {
      noteId: "globex/n1",
      boardId: "globex/b1",
      orgId: "globex",
      authorId: "gus",
      text: "x",
      userIds: ["ada"]
    })
    expect((await list("ada")).mentions).toEqual([])
  })

  it("drops users an edit no longer mentions, and refreshes the excerpt for the rest", async () => {
    const { write, emit, rows } = setup()
    await write("acme/n1", "Hi both", ["ada", "gus"])
    await emit("note.edited", { noteId: "acme/n1", text: "Hi Ada", userIds: ["ada"] })
    expect((await rows()).map((row) => [row.userId, row.excerpt])).toEqual([["ada", "Hi Ada"]])
    await emit("note.edited", { noteId: "acme/n1", text: "Hi nobody", userIds: [] })
    expect(await rows()).toEqual([])
  })

  it("removes mentions by record, group and user", async () => {
    const { write, emit, rows } = setup()
    await write("acme/n1", "x", ["ada", "gus"])
    await write("acme/n2", "x", ["ada"], "ada")
    await emit("note.deleted", { noteId: "acme/n1" })
    expect((await rows()).map((row) => row.subjectId)).toEqual(["acme/n2"])
    await emit("user.removed", { userId: "ada" })
    expect(await rows()).toEqual([])
    await write("acme/n3", "x", ["gus"])
    await emit("board.deleted", { boardId: "acme/b1" })
    await emit("board.archived", { boardId: "acme/b1" })
    expect(await rows()).toEqual([])
  })

  it("caps excerpts at 280 characters", async () => {
    const { write, rows } = setup()
    await write("acme/n1", "y".repeat(400), ["ada"])
    await write("acme/n2", `${"y".repeat(270)} ${mentionToken("ada")}`, ["ada"])
    await write("acme/n3", `${"y".repeat(270)} \\@[ and more text`, ["ada"])
    await write("acme/n4", `@[draft ${"y".repeat(300)} ${mentionToken("ada")}`, ["ada"])
    expect((await rows()).map((row) => row.excerpt)).toEqual([
      "y".repeat(280),
      "y".repeat(270),
      `${"y".repeat(270)} \\@[ and m`,
      `@[draft ${"y".repeat(272)}`
    ])
  })

  it("refuses signed-out callers and bad cursors, and removes a user's mentions from server code", async () => {
    const { app, write, list, rows } = setup()
    await expect(app.api.mentions.listMentions(undefined, { actor: null })).rejects.toMatchObject({
      code: "UNAUTHENTICATED"
    })
    // Every database would take some of these and fail on others.
    const id = crypto.randomUUID()
    const time = new Date().toISOString()
    const broken = [
      [time, "a\0b"],
      [time, "\ud800"],
      ["+275760-09-13T00:00:00.000Z", id],
      ["-000001-01-01T00:00:00.000Z", id]
    ]
    for (const cursor of ["nope", ...broken.map((values) => btoa(JSON.stringify(values)))]) {
      await expect(list("ada", { cursor })).rejects.toMatchObject({ code: "INVALID_INPUT" })
    }
    await write("acme/n1", "x", ["ada"])
    await app.api.mentions.removeUser({ userId: "bob" })
    expect(await rows()).toEqual([])
  })

  it("answers at the feature's own address, and refuses filters it doesn't have", async () => {
    const { app, identity, write } = setup()
    await write("acme/n1", "x", ["ada"])
    await write("acme/n2", "x", ["ada"])
    const get = async (query: string) =>
      app.handler(new Request(`https://app.test/api/apps/mentions${query}`, { headers: identity.headers("ada") }))
    const page = (await (await get("?limit=1")).json()) as MentionPage
    expect(page.mentions.map(({ orgId, subjectId }) => [orgId, subjectId])).toEqual([["acme", "acme/n2"]])
    expect(await (await get(`?cursor=${page.cursor}`)).json()).toMatchObject({
      mentions: [{ subjectId: "acme/n1" }],
      cursor: null
    })
    expect((await get("?userId=gus")).status).toBe(400)
  })

  it("needs the app to declare its sources' subject types", () => {
    const orphan = defineMentionSource({ feature: "notes", subjectTypes: ["page"], events: {} })
    expect(() => createTestApp({ features: [notes, mentions({ sources: [orphan] })], users })).toThrow(
      'The "mentions" feature uses the "page" subject type, but nothing declares it.'
    )
  })
})
