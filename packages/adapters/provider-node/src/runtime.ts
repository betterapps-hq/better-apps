import { createServer } from "node:http"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { getFeatureTables, type BetterApp, type Deployment, type PlannedDatabase } from "better-apps"
import { roomsReady, runRooms } from "./collaboration.js"
import { postgres } from "./databases.js"
import { required } from "./environment.js"

/** Expose only the Fetch handler. Scheduled operations are separate container commands. */
export function server(app: Pick<BetterApp, "handler">, origin: string, ready?: () => Promise<boolean>) {
  const site = new URL(origin).origin
  let draining = false
  const work = new Set<Promise<unknown>>()
  function waitUntil(promise: Promise<unknown>) {
    work.add(promise)
    const settled = () => work.delete(promise)
    void promise.then(settled, settled)
  }
  const http = createServer(async (incoming, outgoing) => {
    try {
      if (incoming.url === "/healthz") {
        const healthy = !draining && (!ready || (await ready()))
        outgoing
          .writeHead(healthy ? 200 : 503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
          .end(healthy ? "OK\n" : "Unavailable\n")
        return
      }
      if (!incoming.url?.startsWith("/")) {
        outgoing.writeHead(400).end()
        return
      }
      const headers = new Headers()
      for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
        headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1])
      }
      const controller = new AbortController()
      outgoing.once("close", () => {
        if (!outgoing.writableFinished) {
          controller.abort()
        }
      })
      const init = {
        headers,
        method: incoming.method,
        body:
          incoming.method === "GET" || incoming.method === "HEAD"
            ? undefined
            : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>),
        duplex: "half" as const,
        signal: controller.signal
      }
      const response = await app.handler(new Request(site + incoming.url, init), { waitUntil })
      for (const [key, value] of response.headers) {
        if (key !== "set-cookie") {
          outgoing.setHeader(key, value)
        }
      }
      const cookies = response.headers.getSetCookie()
      if (cookies.length) {
        outgoing.setHeader("set-cookie", cookies)
      }
      outgoing.writeHead(response.status)
      if (!response.body) {
        outgoing.end()
        return
      }
      await pipeline(response.body, outgoing)
    } catch {
      if (!outgoing.headersSent) {
        outgoing.writeHead(500).end()
      } else {
        outgoing.destroy()
      }
    }
  })
  return {
    http,
    async drain() {
      draining = true
      await new Promise<void>((resolve) => http.close(() => resolve()))
      while (work.size) {
        await Promise.allSettled(work)
      }
    }
  }
}

export type Workload = Pick<BetterApp, "deliverEvents" | "handler"> & { api: object; deployment: Deployment }

export async function runJob(app: Pick<Workload, "deliverEvents" | "api">, job: "events" | "sweep") {
  if (job === "events") {
    const report = await app.deliverEvents()
    if (report.failed) {
      throw new Error("Some events failed. Check the delivery logs before retrying.")
    }
    return
  }
  const files = "attachments" in app.api ? app.api.attachments : undefined
  if (!files || typeof files !== "object" || !("sweep" in files) || typeof files.sweep !== "function") {
    throw new Error("The cleanup job requires attachments.")
  }
  for (let page = 0; page < 3; page++) {
    const result: unknown = await files.sweep()
    if (result && typeof result === "object" && "done" in result && result.done) {
      return
    }
  }
}

/** The packaged migration job calls this directly, without loading the app or its integrations. */
export async function migratePostgres(database: PlannedDatabase) {
  if (database.mode !== "managed") {
    throw new Error("Run migrations for an external database through its owner.")
  }
  if (database.engine !== "postgres" || !Object.hasOwn(postgres.adapters, database.adapter)) {
    throw new Error("Choose a supported PostgreSQL adapter and review the deployment again.")
  }
  await postgres.migrate()
}

/** Starts a single container or job from the same app definition and image. */
export async function runNode(app: Workload, command = process.argv[2] ?? "serve") {
  const { config } = app.deployment
  if (command === "migrate") {
    return migratePostgres(app.deployment.plan(required("BETTER_APPS_ENV")).database)
  }
  if (command === "events" || command === "sweep") {
    return runJob(app, command)
  }
  if (command !== "serve") {
    throw new Error("Choose serve, migrate, events or sweep.")
  }
  const origin = required("BETTER_APPS_ORIGIN")
  // Force lazy feature bindings before reporting readiness.
  if (!app.api) {
    throw new Error("Could not start the app features.")
  }
  const db = config.database({ schema: getFeatureTables(config.features) })
  if (!db.verifySchema || (await db.verifySchema()).length) {
    throw new Error("Verify the deployed database schema before starting the app.")
  }
  const collaboration = !!process.env.BETTER_APPS_ROOM_RELEASE
  const { http, drain } = server(app, origin, collaboration ? roomsReady : undefined)
  const stop = collaboration ? await runRooms(http, origin) : undefined
  process.once("SIGTERM", () => {
    stop?.()
    void drain()
  })
  http.listen(8080, new URL(origin).hostname === "localhost" ? "127.0.0.1" : "0.0.0.0")
}
