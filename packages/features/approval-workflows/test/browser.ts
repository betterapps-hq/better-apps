// A browser's view of the test app: a Better Apps client whose fetch goes straight to `app.handler`, as whoever its
// session says, and the workflows client on top of it.
import { createBetterAppsClient } from "better-apps/client"
import { createWorkflowsClient } from "../src/client.js"
import type { Flow, WorkflowsOptions } from "../src/index.js"
import { setup, visit, type DefaultRules, type ExtraOptions, type Link, type UserId } from "./app.js"

/** Who a page is open for: a user, or someone who opened links. A test can change it, as a sign-in in another tab does. */
export type Session = { userId: UserId | null; links?: readonly Link[] }

export function browser<
  const Flows extends Record<string, Flow>,
  const Rules extends WorkflowsOptions["subjects"] = DefaultRules
>(flows: Flows, session: Session, extra: ExtraOptions<Rules> = {}) {
  const server = setup(flows, extra)
  const { app, identity } = server
  const requests: string[] = []
  /** Actions the server has answered, whether or not the answer has reached the browser yet. */
  const answered: string[] = []
  /** Holds each request to these actions until the test lets it go. */
  const held = new Map<string, Promise<void>>()
  /** Actions whose requests never reach the server, as when a connection drops. */
  const unreachable = new Set<string>()
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    fetch: async (url, init) => {
      const action = url.slice(url.lastIndexOf("/") + 1)
      requests.push(action)
      if (unreachable.has(action)) {
        throw new TypeError("Failed to fetch")
      }
      const { userId, links = [] } = session
      const { headers } = visit(links, userId === null ? {} : identity.headers(userId))
      headers.set("content-type", "application/json")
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
  return { ...server, client, workflows: createWorkflowsClient(client), session, answered, unreachable, hold, asked }
}
