// A browser's view of the test app: a Better Apps client whose fetch goes straight to `app.handler`, signed in as one of
// the test users or visiting through a share, and the comments client on top of it.
import { createBetterAppsClient, type ClientOptions } from "better-apps/client"
import { createCommentsClient } from "../src/client.js"
import { commentsHttp } from "../src/http.js"
import type { CommentsOptions } from "../src/index.js"
import { setup, visitorHeaders, type TestShare, type UserId } from "./app.js"

/** Who's at the browser: a user, or a visitor with what's shared with them and a hex digit that tells guests apart. */
export interface Person {
  userId?: UserId | undefined
  shares?: readonly TestShare[] | undefined
  guest?: string | undefined
}

export function browser(userId: UserId | null = "bob", extra: Partial<CommentsOptions> = {}) {
  const server = setup(extra)
  const { app, identity } = server
  const requests: string[] = []
  let person: Person = userId ? { userId } : {}
  /** Changes who's there without the page knowing, as signing out or opening a link in another tab does. */
  const become = (next: Person) => void (person = next)
  const options: ClientOptions<typeof app> = {
    baseURL: "https://app.test",
    http: { comments: commentsHttp },
    fetch: (url, init) => {
      requests.push(`${init.method} ${new URL(url).pathname.replace("/api/apps/comments", "")}`)
      const headers = new Headers(init.headers)
      const own = {
        ...(person.userId ? identity.headers(person.userId) : {}),
        ...visitorHeaders(person.shares ?? [], person.guest)
      }
      for (const [name, value] of Object.entries(own)) {
        headers.set(name, value)
      }
      return app.handler(new Request(url, { ...init, headers }))
    }
  }
  const client = createBetterAppsClient<typeof app>(options)
  /** A store of its own for the same person, as a server render of the page has. */
  const render = () => createCommentsClient(createBetterAppsClient<typeof app>(options))
  return { ...server, client, comments: createCommentsClient(client), requests, become, render }
}
