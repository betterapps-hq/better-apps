// A browser's view of the test app: a Better Apps client whose fetch goes straight to `app.handler`, as whoever its
// session says, and the workflows client on top of it.
import { createBetterAppsClient } from "better-apps/client"
import { createWorkflowsClient } from "../src/client.js"
import { workflowsHttp } from "../src/http.js"
import type { Flow, WorkflowsOptions } from "../src/index.js"
import { setup, visit, type DefaultRules, type ExtraOptions, type Link, type UserId } from "./app.js"

/** Who a page is open for: a user, or someone who opened links. A test can change it, as a sign-in in another tab does. */
export type Session = { userId: UserId | null; links?: readonly Link[] }

/** The action a request calls, such as `respond`. */
function actionOf(method: string, path: string): string {
  const parts = path.slice("/api/apps/workflows".length).split("/")
  const matches = (own: string) => {
    const ownParts = own.split("/")
    return ownParts.length === parts.length && ownParts.every((part, i) => part.startsWith(":") || part === parts[i])
  }
  const found = Object.entries(workflowsHttp).find(([, http]) => http.method === method && matches(http.path))
  if (!found) {
    throw new Error(`No workflows call answers ${method} ${path}.`)
  }
  return found[0]
}

export function browser<
  const Flows extends Record<string, Flow>,
  const Rules extends WorkflowsOptions["subjects"] = DefaultRules
>(flows: Flows, session: Session, extra: ExtraOptions<Rules> = {}) {
  const server = setup(flows, extra)
  const { app, identity } = server
  const requests: string[] = []
  /** Where each request went, such as `GET /inbox?limit=20`, and what it sent. */
  const sent: { address: string; author: string | null; body: unknown }[] = []
  /** Actions the server has answered, whether or not the answer has reached the browser yet. */
  const answered: string[] = []
  /** Holds each request to these actions until the test lets it go. */
  const held = new Map<string, Promise<void>>()
  /** Actions whose requests never reach the server, as when a connection drops. */
  const unreachable = new Set<string>()
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    http: { workflows: workflowsHttp },
    fetch: async (url, init) => {
      const { pathname, search } = new URL(url)
      const method = init.method ?? "GET"
      const action = actionOf(method, pathname)
      const headers = new Headers(init.headers)
      requests.push(action)
      sent.push({
        address: `${method} ${pathname.slice("/api/apps/workflows".length)}${search}`,
        author: headers.get("shown-author"),
        body: typeof init.body === "string" ? JSON.parse(init.body) : null
      })
      if (unreachable.has(action)) {
        throw new TypeError("Failed to fetch")
      }
      const { userId, links = [] } = session
      for (const [name, value] of visit(links, userId === null ? {} : identity.headers(userId)).headers) {
        headers.set(name, value)
      }
      const response = await app.handler(new Request(url, { ...init, headers }))
      answered.push(action)
      await held.get(action)
      return response
    }
  })
  /** Keeps the answers to an action from arriving until the returned function is called. */
  const hold = (action: string) => {
    let release = (): void => undefined
    held.set(action, new Promise((resolve) => (release = resolve)))
    return () => {
      held.delete(action)
      release()
    }
  }
  /** What was asked for since the last call. */
  const asked = () => requests.splice(0)
  return {
    ...server,
    client,
    workflows: createWorkflowsClient(client),
    session,
    sent,
    answered,
    unreachable,
    hold,
    asked
  }
}
