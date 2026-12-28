// A browser's view of a test app: a Better Apps client whose fetch goes straight to `app.handler`, as whoever its
// session says.
import { createBetterAppsClient, type BetterAppsClient } from "better-apps/client"
import { createWebhooksClient } from "../src/client.js"
import { webhooksHttp } from "../src/http.js"
import type { setup, TestApp } from "./app.js"

/** Who the page is open for. A test can change it, as signing in from another tab does. */
export type Session = { userId: string | null }

export function browser<Test extends Pick<ReturnType<typeof setup>, "identity" | "waitUntil"> & { app: object }>(
  test: Test,
  userId: string | null = "alex"
) {
  // Which schema an app has makes no difference to how it's reached.
  const { app, identity, waitUntil } = test as unknown as TestApp
  const session: Session = { userId }
  const requests: string[] = []
  /** Holds the answer to each request like this one until the test lets it go. */
  const held = new Map<string, Promise<void>>()
  /** How many of the next requests don't get an answer. */
  const dropped = { count: 0 }
  const client = createBetterAppsClient<TestApp["app"]>({
    baseURL: "https://app.test",
    http: { webhooks: webhooksHttp },
    headers: () => (session.userId === null ? {} : identity.headers(session.userId)),
    fetch: async (url, init) => {
      const { pathname } = new URL(url)
      const path = pathname.replace("/api/apps/webhooks", "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id")
      const request = `${init.method ?? "GET"} ${path}`
      requests.push(request)
      if (dropped.count > 0) {
        dropped.count -= 1
        throw new TypeError("Failed to fetch")
      }
      const response = await app.handler(new Request(url, init), { waitUntil })
      await held.get(request)
      return response
    }
  })
  /** Keeps the answers to a request from arriving until the returned function is called. */
  const hold = (request: string) => {
    let release = (): void => undefined
    held.set(request, new Promise((resolve) => (release = resolve)))
    return () => {
      held.delete(request)
      release()
    }
  }
  /** What was asked for since the last time. */
  const asked = () => requests.splice(0)
  return {
    client: client as unknown as BetterAppsClient<Test["app"]>,
    webhooks: createWebhooksClient(client),
    session,
    dropped,
    hold,
    asked
  }
}
