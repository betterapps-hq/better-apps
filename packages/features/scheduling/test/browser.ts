// A browser's view of a test app: a Better Apps client whose fetch goes straight to `app.handler`, as whoever its
// session says.
import { createBetterAppsClient, type BetterAppsClient } from "better-apps/client"
import { createSchedulingClient } from "../src/client.js"
import { schedulingHttp } from "../src/http.js"
import type { setup, TestApp } from "./app.js"

/** Who the page is open for. A test can change it, as signing in from another tab does. */
export type Session = { userId: string | null }

export function browser<Test extends Pick<ReturnType<typeof setup>, "identity"> & { app: object }>(
  test: Test,
  userId: string | null = null
) {
  // Which schemas an app has makes no difference to how it's reached.
  const { app, identity } = test as unknown as Pick<TestApp, "app" | "identity">
  const session: Session = { userId }
  const requests: string[] = []
  /** Holds the answer to each request like this one until the test lets it go. */
  const held = new Map<string, Promise<void>>()
  /** How many requests don't get an answer, by whether the server still got them. */
  const dropped = { before: 0, after: 0 }
  const client = createBetterAppsClient<TestApp["app"]>({
    baseURL: "https://app.test",
    http: { scheduling: schedulingHttp },
    headers: () => (session.userId === null ? {} : identity.headers(session.userId)),
    fetch: async (url, init) => {
      const { pathname } = new URL(url)
      const path = pathname.replace("/api/apps/scheduling", "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id")
      const request = `${init.method ?? "GET"} ${path}`
      requests.push(request)
      if (dropped.before > 0) {
        dropped.before -= 1
        throw new TypeError("Failed to fetch")
      }
      const response = await app.handler(new Request(url, init))
      if (dropped.after > 0) {
        dropped.after -= 1
        throw new TypeError("Failed to fetch")
      }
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
    scheduling: createSchedulingClient(client),
    session,
    dropped,
    hold,
    asked
  }
}
