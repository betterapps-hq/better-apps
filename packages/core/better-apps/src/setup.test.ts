import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { memoryDatabase } from "../test/memory-database.js"
import {
  createBetterApps,
  defineAction,
  defineEvent,
  defineFeature,
  localIdentity,
  setupFeature,
  type ActionContext,
  type BetterAppsEvent,
  type BetterAppsFeature,
  type EventContext,
  type EventHandlers,
  type ReceivedEventData,
  type RouteContext,
  type StandardSchemaV1
} from "./index.js"

const events = {
  "note.added": defineEvent<{ noteId: string; addedAt: Date }>(),
  "note.removed": defineEvent<{ noteId: string }>()
}
const own = setupFeature({ events })

const input: StandardSchemaV1<{ text: string }> = {
  "~standard": { version: 1, vendor: "test", validate: (value) => ({ value: value as { text: string } }) }
}

const notes = own.defineFeature({
  id: "notes",
  actions: {
    add: own.defineAction({
      input,
      handler: ({ input: { text }, emit, now }) => {
        emit("note.added", { noteId: text, addedAt: now })
        return { noteId: text }
      }
    }),
    purge: own.defineAction({ serverOnly: true, handler: () => "purged" })
  },
  http: { add: { method: "POST", path: "/" } },
  routes: {
    remove: own.defineRoute({
      path: "/remove/:noteId",
      method: "GET",
      handler: ({ params, emit }) => {
        emit("note.removed", { noteId: params.noteId ?? "" })
        return new Response("removed")
      }
    })
  },
  on: { notes: { "note.added": (event, { emit }) => emit("note.removed", { noteId: `after ${event.type}` }) } }
})

function setup<const Features extends readonly BetterAppsFeature[]>(features: Features) {
  return createBetterApps({ database: memoryDatabase().database, identity: localIdentity(), features })
}

describe("setupFeature", () => {
  it("declares a feature whose actions, routes and handlers emit its events", async () => {
    const received: Pick<BetterAppsEvent, "type" | "data">[] = []
    const audit = defineFeature({
      id: "audit",
      on: {
        notes: {
          "note.added": ({ type, data }) => void received.push({ type, data }),
          "note.removed": ({ type, data }) => void received.push({ type, data })
        }
      }
    })
    const app = setup([notes, audit])
    await app.api.notes.add({ text: "n1" })
    await app.handler(new Request("https://app.test/remove/n2"))
    expect(received).toEqual([
      { type: "note.added", data: expect.objectContaining({ noteId: "n1" }) },
      { type: "note.removed", data: { noteId: "after note.added" } },
      { type: "note.removed", data: { noteId: "n2" } }
    ])
  })

  it("keeps the types of its calls, its events and what only the server calls", () => {
    expect(notes.events).toBe(events)
    const app = setup([notes])
    expectTypeOf(app.api.notes.add).parameter(0).toEqualTypeOf<{ text: string }>()
    expectTypeOf(app.api.notes.add).returns.resolves.toEqualTypeOf<{ noteId: string }>()
    expectTypeOf(notes.actions.purge.serverOnly).toEqualTypeOf<true | undefined>()
    type Events = typeof app.$Infer.Events
    expectTypeOf<Extract<Events, { type: "note.added" }>["data"]>().toEqualTypeOf<{ noteId: string; addedAt: string }>()
  })

  it("types what's emitted by the event's name in an action, a route and a handler", () => {
    type Emit = ActionContext<unknown, typeof events>["emit"]
    expectTypeOf<RouteContext<typeof events>["emit"]>().toEqualTypeOf<Emit>()
    expectTypeOf<EventContext<typeof events>["emit"]>().toEqualTypeOf<Emit>()
    const check = (emit: Emit) => {
      expectTypeOf(emit<"note.added">)
        .parameter(1)
        .toEqualTypeOf<{ noteId: string; addedAt: Date }>()
      expectTypeOf(emit<"note.added">).returns.toEqualTypeOf<void>()

      // Each of these is a mistake that doesn't compile. None of them runs.
      return [
        // @ts-expect-error -- No event has this name.
        () => emit("note.aded", { noteId: "n1", addedAt: new Date() }),
        // @ts-expect-error -- The event has data.
        () => emit("note.added"),
        // @ts-expect-error -- The event says when it was added.
        () => emit("note.added", { noteId: "n1" }),
        // @ts-expect-error -- The date is a Date.
        () => emit("note.added", { noteId: "n1", addedAt: "yesterday" }),
        // @ts-expect-error -- The data has no such field.
        () => emit("note.removed", { noteId: "n1", reason: "old" }),
        // @ts-expect-error -- No option has this name.
        () => emit("note.removed", { noteId: "n1" }, { latr: true })
      ]
    }
    expectTypeOf(check).toBeFunction()
  })

  it("types the feature's `emit` in handlers that `EventHandlers` types, too", () => {
    type Received = ReceivedEventData<typeof events>
    const handlers = {
      "note.added": ({ data }, { emit }) => {
        expectTypeOf(data).toEqualTypeOf<{ noteId: string; addedAt: string }>()
        emit("note.removed", { noteId: data.noteId })
        // @ts-expect-error -- No event has this name.
        emit("note.gone", { noteId: data.noteId })
      }
    } satisfies EventHandlers<Received, typeof events>
    expectTypeOf(own.defineFeature({ id: "notes", on: { notes: handlers } }).events).toEqualTypeOf<typeof events>()
  })

  it("leaves nothing to emit without it", () => {
    const action = defineAction({
      handler: ({ emit }) => {
        // @ts-expect-error -- A feature's events are given to `setupFeature`.
        emit("note.removed", { noteId: "n1" })
      }
    })
    defineFeature({
      id: "relay",
      events,
      // @ts-expect-error -- The same, also when `defineFeature` lists them.
      on: { notes: { "note.added": (_, { emit }) => emit("note.removed", { noteId: "n1" }) } }
    })
    // @ts-expect-error -- They're listed once.
    own.defineFeature({ id: "notes", events })
    expectTypeOf(action.handler).parameter(0).toEqualTypeOf<ActionContext<unknown>>()
  })
})
