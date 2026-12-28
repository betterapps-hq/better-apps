import { describe, expect, it, vi } from "vite-plus/test"
import { memoryDatabase } from "../test/memory-database.js"
import {
  createBetterApps,
  defineAction,
  defineEvent,
  defineFeature,
  localIdentity,
  setupFeature,
  type BetterAppsFeature,
  type ErrorContext
} from "./index.js"

const own = setupFeature({ events: { "file.added": defineEvent<{ fileId: string }>() } })
const files = own.defineFeature({
  id: "files",
  actions: {
    add: own.defineAction({ serverOnly: true, handler: ({ emit }) => emit("file.added", { fileId: "f1" }) })
  }
})

function setup<const Features extends readonly BetterAppsFeature[]>(features: Features) {
  const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
  const app = createBetterApps({
    database: memoryDatabase().database,
    identity: localIdentity(),
    features: [files, ...features] as const,
    onError
  })
  return { app, onError }
}

type Given = ((promise: Promise<unknown>) => void) | undefined

/** A feature that does the same with the `waitUntil` of an action, an event handler and its scheduled work. */
const everywhere = (act: (waitUntil: Given) => void) =>
  defineFeature({
    id: "previews",
    actions: { make: defineAction({ serverOnly: true, handler: ({ waitUntil }) => act(waitUntil) }) },
    on: { files: { "file.added": (_event, { waitUntil }) => act(waitUntil) } },
    scheduled: ({ waitUntil }) => act(waitUntil)
  })

describe("waitUntil in actions, event handlers and scheduled work", () => {
  it("is missing when whoever calls has none, so they know to wait for the work themselves", async () => {
    const given: Given[] = []
    const { app } = setup([everywhere((waitUntil) => void given.push(waitUntil))])
    await app.api.previews.make()
    await app.api.files.add()
    await app.deliverEvents()
    expect(given).toEqual([undefined, undefined, undefined])
  })

  it("keeps work running after the call returns, and reports its failure without rejecting", async () => {
    const failure = new Error("The server is slow")
    let fail: () => void = () => undefined
    const work = new Promise<void>((_, reject) => (fail = () => reject(failure)))
    const { app, onError } = setup([everywhere((waitUntil) => waitUntil?.(work))])
    const kept: Promise<unknown>[] = []
    const waitUntil = (promise: Promise<unknown>) => void kept.push(promise)
    await app.api.previews.make(undefined, { waitUntil })
    await app.api.files.add(undefined, { waitUntil })
    expect(await app.deliverEvents({ waitUntil })).toEqual({ delivered: 0, failed: 0 })
    expect(onError).not.toHaveBeenCalled()
    fail()
    // Everything handed over settles, and none of it rejects, which would stop a Node server.
    await expect(Promise.all(kept)).resolves.toBeDefined()
    expect(onError.mock.calls).toEqual([
      [failure, { feature: "previews", action: "make" }],
      [failure, { feature: "files", event: expect.objectContaining({ type: "file.added" }) }],
      [failure, { feature: "previews" }]
    ])
  })

  it("is the platform's in an action called over HTTP", async () => {
    const kept: Promise<unknown>[] = []
    const { app } = setup([
      defineFeature({
        id: "previews",
        http: { make: { method: "POST", path: "/" } },
        actions: {
          make: defineAction({
            handler: ({ waitUntil }) => {
              waitUntil?.(Promise.resolve())
              return { isKept: waitUntil !== undefined }
            }
          })
        }
      })
    ])
    const call = () => {
      const headers = { "content-type": "application/json" }
      return new Request("https://app.example.com/api/apps/previews", { method: "POST", headers })
    }
    const response = await app.handler(call(), { waitUntil: (promise) => void kept.push(promise) })
    expect([await response.json(), kept.length]).toEqual([{ isKept: true }, 1])
    expect(await (await app.handler(call())).json()).toEqual({ isKept: false })
  })

  it("lets the work go on when the platform refuses it", async () => {
    let isDone = false
    const { app } = setup([
      everywhere((waitUntil) =>
        waitUntil?.(
          Promise.resolve().then(() => {
            isDone = true
          })
        )
      )
    ])
    await app.api.previews.make(undefined, {
      waitUntil: () => {
        throw new Error("The context has ended")
      }
    })
    expect(isDone).toBe(true)
  })
})
