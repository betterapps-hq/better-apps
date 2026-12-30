// How core delivers events, on every database. Core's own tests can't use a real one, since the adapter for it depends on
// core.
import { defineEvent, defineFeature, eventModel, setupFeature, type BetterAppsEvent } from "better-apps"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { createTestApp } from "./index.js"

const minute = 60_000

const setup = setupFeature({
  events: { "note.added": defineEvent<{ noteId: string }>(), "note.checked": defineEvent<{ noteId: string }>() }
})

function stopIf(isTime: boolean) {
  if (isTime) {
    throw new Error("The server stopped.")
  }
}

/** An app that saves notes with an event for each, and checks every note it hears of. */
function notesApp(onAdded: (event: BetterAppsEvent, isAgain: boolean) => void = () => undefined) {
  const added: string[] = []
  const checked: string[] = []
  const errors: unknown[] = []
  const notes = setup.defineFeature({
    id: "notes",
    schema: { note: { fields: { text: { type: "string" }, checks: { type: "number", defaultValue: 0 } } } },
    actions: {
      add: setup.defineAction({
        serverOnly: true,
        handler: async ({ db, emit }) => {
          const noteId = crypto.randomUUID()
          emit("note.added", { noteId })
          await db.batch([{ type: "create", model: "notes.note", data: { id: noteId, text: "Hi", checks: 0 } }])
          return noteId
        }
      })
    }
  })
  const checker = defineFeature({
    id: "checker",
    on: {
      notes: {
        "note.added": (event: BetterAppsEvent<{ noteId: string }>) => {
          onAdded(event, added.includes(event.data.noteId))
          added.push(event.data.noteId)
        }
      }
    }
  })
  const listener = defineFeature({
    id: "listener",
    on: { notes: { "note.added": (event: BetterAppsEvent<{ noteId: string }>) => void checked.push(event.id) } }
  })
  const test = createTestApp({ features: [notes, checker, listener], onError: (error) => void errors.push(error) })
  return { ...test, added, checked, errors, waiting: async () => test.app.db.findMany({ model: eventModel }) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("delivering events", () => {
  it("saves an event with the change it's about, or neither", async () => {
    const { app, database, added, waiting } = notesApp()
    const recover = database.onWrite((operation) =>
      stopIf(operation.type === "create" && operation.model === "notes.note")
    )
    await expect(app.api.notes.add()).rejects.toThrow("The server stopped.")
    recover()
    await app.deliverEvents()
    expect([await app.db.count({ model: "notes.note" }), await waiting(), added]).toEqual([0, [], []])
    const noteId = await app.api.notes.add()
    await app.deliverEvents()
    expect([await app.db.count({ model: "notes.note" }), await waiting(), added]).toEqual([1, [], [noteId]])
  })

  it("gives each event to each handler once when several runs start together", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const { app, database, added, waiting } = notesApp()
    // As if the server stopped each time right after saving, so that all of them wait for the scheduled job.
    const recover = database.onWrite(({ type }) => stopIf(type !== "create" && type !== "createMany"))
    const noteIds = await Promise.all(Array.from({ length: 25 }, async () => app.api.notes.add()))
    recover()
    expect(await waiting()).toHaveLength(25)
    added.splice(0)
    vi.setSystemTime(Date.now() + 10 * minute)
    await Promise.all(Array.from({ length: 5 }, async () => app.deliverEvents()))
    expect([...added].sort()).toEqual([...noteIds].sort())
    expect(await waiting()).toEqual([])
  })

  it("keeps an event whose handler fails, says what went wrong, and tries again later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    let isDown = true
    const { app, added, errors, waiting } = notesApp(() => {
      if (isDown) {
        throw new Error("The server is down.")
      }
    })
    const noteId = await app.api.notes.add()
    await app.deliverEvents()
    expect(await waiting()).toMatchObject([
      { feature: "notes", type: "note.added", data: { noteId }, attempts: 1, lastError: "The server is down." }
    ])
    expect(errors).toHaveLength(1)
    isDown = false
    // Not before its time.
    await app.deliverEvents()
    expect(added).toEqual([])
    vi.setSystemTime(Date.now() + 2 * minute)
    await app.deliverEvents()
    expect([added, await waiting()]).toEqual([[noteId], []])
  })

  it("delivers an event again when the server stops before it's removed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const { app, database, checked, waiting } = notesApp()
    const recover = database.onWrite(({ type, model }) => stopIf(type === "deleteMany" && model === eventModel))
    await app.api.notes.add()
    await app.deliverEvents()
    expect(await waiting()).toHaveLength(1)
    recover()
    vi.setSystemTime(Date.now() + 10 * minute)
    await app.deliverEvents()
    expect(await waiting()).toEqual([])
    // The same event, so a handler can tell that it had it.
    expect(new Set(checked).size).toBe(1)
    expect(checked.length).toBeGreaterThan(1)
  })
})
