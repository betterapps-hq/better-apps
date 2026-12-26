// A browser's view of the test app: a Better Apps client whose fetch goes straight to `app.handler`, signed in as one of
// the test users, and the reactions client on top of it.
import { createBetterAppsClient } from "better-apps/client"
import { createReactionsClient } from "../src/client.js"
import { reactionsHttp } from "../src/http.js"
import type { ReactionsOptions } from "../src/index.js"
import { setup, type UserId } from "./app.js"

/** The action a request calls, such as `react`. */
function actionOf(method: string, path: string): string {
  const parts = path.slice("/api/apps/reactions".length).split("/")
  const matches = (own: string) => {
    const ownParts = own === "/" ? [""] : own.split("/")
    return ownParts.length === parts.length && ownParts.every((part, i) => part.startsWith(":") || part === parts[i])
  }
  const found = Object.entries(reactionsHttp).find(([, http]) => http.method === method && matches(http.path))
  if (!found) {
    throw new Error(`No reactions call answers ${method} ${path}.`)
  }
  return found[0]
}

/** `reactorsPerPage` asks for that many reactors a page, so a test can page through a few. */
export function browser(
  userId: UserId | null = "bob",
  extra: Partial<ReactionsOptions> = {},
  { reactorsPerPage }: { reactorsPerPage?: number } = {}
) {
  const server = setup(extra)
  const { app, identity } = server
  // The actions called, in order, and the addresses the calls went to.
  const requests: string[] = []
  const addresses: string[] = []
  // Actions the server has answered, whether or not the answer reached the browser yet.
  const answered: string[] = []
  // Calls to a held action wait until it's let go, so a test can make the server answer late.
  const held = new Map<string, Promise<void>>()
  // Answers of an action held this way wait after the server has answered, so a test can make an answer arrive stale.
  const heldAnswers = new Map<string, Promise<void>>()
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    http: { reactions: reactionsHttp },
    fetch: async (address, init) => {
      const url = new URL(address)
      const method = init.method ?? "GET"
      const action = actionOf(method, url.pathname)
      requests.push(action)
      addresses.push(`${method} ${url.pathname}${url.search}`)
      await held.get(action)
      const headers = new Headers(init.headers)
      for (const [name, value] of Object.entries(userId ? identity.headers(userId) : {})) {
        headers.set(name, value)
      }
      if (action === "listReactors" && reactorsPerPage !== undefined) {
        url.searchParams.set("limit", String(reactorsPerPage))
      }
      const response = await app.handler(new Request(url, { ...init, headers }))
      answered.push(action)
      await heldAnswers.get(action)
      return response
    }
  })
  const holdIn = (waiting: Map<string, Promise<void>>, action: string) => {
    const releases: (() => void)[] = []
    waiting.set(
      action,
      new Promise<void>((resolve) => {
        releases.push(resolve)
      })
    )
    return () => {
      waiting.delete(action)
      releases.forEach((release) => release())
    }
  }
  const hold = (action: string) => holdIn(held, action)
  const holdAnswer = (action: string) => holdIn(heldAnswers, action)
  return {
    ...server,
    client,
    reactions: createReactionsClient(client),
    requests,
    addresses,
    answered,
    hold,
    holdAnswer
  }
}
