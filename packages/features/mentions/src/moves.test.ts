import { createTestApp } from "@better-apps/testing"
import { defineEvent, setupFeature } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { defineMentionSource, mentionModel, mentions, type Mention, type MentionHandlers } from "./index.js"

type NotesEventData = {
  "note.written": { noteId: string; boardId: string; userIds: string[] }
  "note.moved": { noteId: string }
  "board.moved": { boardId: string }
}

/** Any of the notes' events, as a test sends it. */
type NotesEvent = {
  [Type in keyof NotesEventData]: { type: Type; data: NotesEventData[Type] }
}[keyof NotesEventData]

const noteMentions = defineMentionSource({
  feature: "notes",
  subjectTypes: ["note"],
  events: {
    "note.written": ({ data: { noteId, boardId, userIds } }) => ({
      add: userIds.map((userId) => ({ userId, subjectType: "note", subjectId: noteId, groupId: boardId }))
    }),
    "note.moved": ({ data: { noteId } }) => ({ move: [{ subjectType: "note", subjectId: noteId }] }),
    "board.moved": ({ data: { boardId } }) => ({ moveGroups: [boardId] })
  } satisfies MentionHandlers<NotesEventData>
})

/**
 * Notes on boards, each in the organization `orgs` holds, or none. A note missing from it was deleted. `onLookup` runs
 * once, after the next lookup has read a note's organization and before it answers, so a test can move the note then.
 */
function setup() {
  const orgs = new Map<string, string | null>()
  let onLookup: (() => Promise<unknown>) | undefined
  const { defineAction, defineFeature } = setupFeature({
    events: {
      "note.written": defineEvent<NotesEventData["note.written"]>(),
      "note.moved": defineEvent<NotesEventData["note.moved"]>(),
      "board.moved": defineEvent<NotesEventData["board.moved"]>()
    }
  })
  const notes = defineFeature({
    id: "notes",
    subjects: {
      note: {
        getOrgId: async ({ subjectId }) => {
          const orgId = orgs.get(subjectId) ?? null
          const run = onLookup
          onLookup = undefined
          await run?.()
          return orgId
        },
        canView: ({ actor, subjectId }) => orgs.has(subjectId) && actor.orgId === orgs.get(subjectId)
      }
    },
    actions: {
      emit: defineAction({
        serverOnly: true,
        handler: ({ input, emit }) => {
          const { type, data } = input as NotesEvent
          emit(type, data)
        }
      })
    }
  })
  const errors: unknown[] = []
  const { app, identity } = createTestApp({
    features: [notes, mentions({ sources: [noteMentions] })],
    users: [{ id: "ada", name: "Ada Lovelace", orgId: "acme" }],
    onError: (error) => void errors.push(error)
  })
  const emit = (type: string, data: unknown) => app.api.notes.emit({ type, data })
  const adaIn = (orgId: string | null) => ({ actor: { ...identity.actor("ada"), orgId } })
  return {
    orgs,
    errors,
    write: async (noteId: string, orgId: string | null, userIds = ["ada"]) => {
      orgs.set(noteId, orgId)
      await emit("note.written", { noteId, boardId: "b1", userIds })
    },
    rewrite: (noteId: string) => emit("note.written", { noteId, boardId: "b1", userIds: ["ada"] }),
    noteMoved: (noteId: string) => emit("note.moved", { noteId }),
    boardMoved: () => emit("board.moved", { boardId: "b1" }),
    duringNextLookup: (run: () => Promise<unknown>) => {
      onLookup = run
    },
    listIn: async (orgId: string | null) =>
      (await app.api.mentions.listMentions({ limit: 50 }, adaIn(orgId))).mentions
        .map((mention) => mention.subjectId)
        .sort(),
    rows: () => app.db.findMany<Mention>({ model: mentionModel, sortBy: { field: "id", direction: "asc" } })
  }
}

describe("mentions in records that move to another organization", () => {
  it("moves one record's mentions, for everyone it mentions, and leaves the rest of its group", async () => {
    const { orgs, write, noteMoved, listIn, rows } = setup()
    await write("n1", "acme", ["ada", "bob"])
    await write("n2", "acme")
    orgs.set("n1", "globex")
    await noteMoved("n1")
    expect(await listIn("globex")).toEqual(["n1"])
    expect(await listIn("acme")).toEqual(["n2"])
    expect((await rows()).map((row) => `${row.userId} ${row.subjectId} ${row.orgId}`).sort()).toEqual([
      "ada n1 globex",
      "ada n2 acme",
      "bob n1 globex"
    ])
  })

  it("moves a whole group, to no organization and back", async () => {
    const { orgs, write, boardMoved, listIn } = setup()
    await write("n1", "acme")
    await write("n2", "acme")
    for (const orgId of [null, "globex"]) {
      orgs.set("n1", orgId)
      orgs.set("n2", orgId)
      await boardMoved()
      expect(await listIn(orgId)).toEqual(["n1", "n2"])
    }
    expect(await listIn(null)).toEqual([])
  })

  it("changes nothing when the same move is reported again", async () => {
    const { orgs, write, noteMoved, boardMoved, rows } = setup()
    await write("n1", "acme")
    orgs.set("n1", "globex")
    await noteMoved("n1")
    const moved = await rows()
    expect(moved).toMatchObject([{ orgId: "globex" }])
    await noteMoved("n1")
    await boardMoved()
    expect(await rows()).toEqual(moved)
  })

  it("finds a group's organization past deleted records, however many come first", async () => {
    const { orgs, write, boardMoved, rows } = setup()
    for (let index = 0; index < 55; index += 1) {
      await write(`n${index}`, "acme")
    }
    // The last mention in the order the group is read, so its note is on the second page.
    const kept = (await rows()).at(-1)?.subjectId ?? ""
    orgs.clear()
    orgs.set(kept, "globex")
    await boardMoved()
    // Read from the table, since a list holds one page and the note kept can be on the next.
    expect((await rows()).map((row) => row.orgId)).toEqual(Array.from({ length: 55 }, () => "globex"))
  })

  it("puts a redelivered mention in the organization its record is in now", async () => {
    const { orgs, write, rewrite, listIn, rows } = setup()
    await write("n1", "acme")
    orgs.set("n1", "globex")
    await rewrite("n1")
    expect(await rows()).toHaveLength(1)
    expect(await listIn("globex")).toEqual(["n1"])
  })

  it("follows a record that moves while its mention is being added", async () => {
    const { orgs, errors, write, noteMoved, duringNextLookup, listIn } = setup()
    duringNextLookup(async () => {
      orgs.set("n1", "globex")
      await noteMoved("n1")
    })
    await write("n1", "acme")
    expect(await listIn("globex")).toEqual(["n1"])
    expect(errors).toEqual([])
  })

  it("keeps the later of two moves handled at the same time", async () => {
    const { orgs, errors, write, noteMoved, boardMoved, duringNextLookup, listIn } = setup()
    await write("n1", "acme")
    for (const [first, second, report] of [
      ["globex", "initech", () => noteMoved("n1")],
      ["umbrella", "hooli", boardMoved]
    ] as const) {
      orgs.set("n1", first)
      duringNextLookup(async () => {
        orgs.set("n1", second)
        await report()
      })
      await report()
      expect(await listIn(second)).toEqual(["n1"])
    }
    expect(errors).toEqual([])
  })
})
