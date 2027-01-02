// The whole site in this process: the app's own routes, server functions, features and rooms, on a database, files and
// WebSockets that are kept in memory.
import { createServerEntry } from "@tanstack/react-start/server"
import { withFrameworkRequest } from "void/_env"
import { createEmailTestHarness } from "void/email/testing"
import { underWay } from "./underWay"
import { env } from "./workers"
import { createD1 } from "./workers/d1"
import { createNamespace } from "./workers/durableObjects"
import { createBucket } from "./workers/r2"

export const siteUrl = "https://pages.localhost"

type Handlers = Record<string, (given: { request: Request; context: object }) => Promise<Response>>

/** The app's routes that answer requests, by how their addresses start. */
const routes: readonly [string, () => Promise<{ Route: { options: unknown } }>][] = [
  ["/api/auth/", () => import("../src/routes/api/auth/$")],
  ["/api/apps/", () => import("../src/routes/api/apps/$")],
  ["/s/", () => import("../src/routes/s/$")]
]

/** What requests left to do after they were answered. */
const unfinished = new Set<Promise<unknown>>()

/** Runs something on the server while it handles a request. */
export async function during<Result>(request: Request, work: () => Promise<Result>): Promise<Result> {
  return underWay(async () => {
    let result: Promise<Result> | undefined
    const host = { waitUntil: (promise: Promise<unknown>) => void unfinished.add(promise) }
    await createServerEntry({
      async fetch() {
        result = Promise.resolve(withFrameworkRequest(env, work, host as never))
        await result.catch(() => undefined)
        return new Response(null, { status: 204 })
      }
    }).fetch(request)
    return result as Promise<Result>
  })
}

/** Answers a request the way the site does. */
export async function answer(request: Request): Promise<Response> {
  return underWay(async () => {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith("/rooms/")) {
      const { upgrade } = await import("../src/server/roomBinding")
      return upgrade(request, siteUrl)
    }
    const load = routes.find(([start]) => pathname.startsWith(start))?.[1]
    if (!load) {
      return new Response(null, { status: 404 })
    }
    const { options } = (await load()).Route
    const { handlers } = (options as { server: { handlers: Handlers } }).server
    const handle = handlers[request.method] ?? handlers.ANY
    return handle ? during(request, async () => handle({ request, context: {} })) : new Response(null, { status: 405 })
  })
}

/** Waits for what the server still does after its answers, such as telling features about each other's events. */
export async function finishWork(): Promise<void> {
  while (unfinished.size > 0) {
    const working = [...unfinished]
    await Promise.all(working)
    for (const each of working) {
      unfinished.delete(each)
    }
  }
}

/** Every email the site sent. */
export const emails = createEmailTestHarness()

/** Void reads who emails come from here, and sends none without it. */
const setSender = (sender: string | undefined) => void Object.assign(env, { __VOID_EMAIL_FROM: sender })

/** Has the site fail to send emails, until the next test. */
export const failEmails = () => setSender(undefined)

/** Starts the site afresh, empty or with what another one's database has. */
export async function openSite(from?: { database: ReturnType<typeof createD1> }) {
  const { PageRoom, PresenceRoom } = await import("../src/worker")
  const site = {
    database: createD1(from?.database),
    files: createBucket(),
    pageRooms: createNamespace(PageRoom as never, env),
    peopleRooms: createNamespace(PresenceRoom as never, env)
  }
  Object.assign(env, {
    DB: site.database,
    STORAGE: site.files,
    PAGE_ROOM: site.pageRooms,
    PRESENCE_ROOM: site.peopleRooms
  })
  emails.clear()
  setSender("Better Pages <pages@betterpages.example>")
  return site
}

export type Site = Awaited<ReturnType<typeof openSite>>
