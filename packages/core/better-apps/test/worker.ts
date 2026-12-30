// A Worker that has an app record what it does with the tracing that Cloudflare has built in.
import { tracing } from "cloudflare:workers"
import { createBetterApps, defineAction, defineFeature, workersTracing, type Telemetry } from "../src/index.js"
import { memoryDatabase } from "./memory-database.js"

const notes = defineFeature({
  id: "notes",
  schema: { note: { fields: { text: { type: "string" } } } },
  actions: {
    add: defineAction({
      serverOnly: true,
      handler: async ({ db }) => {
        await db.create({ model: "notes.note", data: { id: "n-1", text: "Buy paint" } })
        return db.count({ model: "notes.note" })
      }
    }),
    fail: defineAction({
      serverOnly: true,
      handler: async ({ db }) => {
        await db.count({ model: "notes.note" })
        throw new RangeError("No.")
      }
    })
  }
})

export default {
  async fetch(): Promise<Response> {
    const errors: string[] = []
    const started: string[] = []
    const cloudflare = workersTracing(tracing)
    const telemetry: Telemetry = {
      startSpan: (name, attributes, work) => {
        started.push(name)
        return cloudflare.startSpan(name, attributes, work)
      }
    }
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: { getActor: async () => null, getActorsFor: async () => [] },
      features: [notes],
      telemetry,
      onError: (error) => void errors.push(String(error))
    })
    const count = await app.api.notes.add()
    const failure = await app.api.notes.fail().catch(String)
    return Response.json({ count, failure, errors, started })
  }
}
