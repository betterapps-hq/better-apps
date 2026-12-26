// A browser's view of the test app: a Better Apps client whose fetch goes straight to `app.handler`, signed in as one of
// the test users, and the domains client on top of it.
import { createBetterAppsClient } from "better-apps/client"
import { createDomainsClient } from "../src/client.js"
import { domainsHttp } from "../src/http.js"
import { setup, type UserId } from "./app.js"

export function browser(userId: UserId | null = "ada") {
  const server = setup()
  const { app, identity } = server
  const requests: string[] = []
  // Calls with a held method wait until it's let go, so a test can make the server answer late.
  const held = new Map<string, Promise<void>>()
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    http: { domains: domainsHttp },
    fetch: async (url, init) => {
      const method = init.method ?? "GET"
      requests.push(`${method} ${new URL(url).pathname}`)
      await held.get(method)
      const headers = new Headers(init.headers)
      for (const [name, value] of Object.entries(userId ? identity.headers(userId) : {})) {
        headers.set(name, value)
      }
      return app.handler(new Request(url, { ...init, headers }))
    }
  })
  const hold = (method: string) => {
    let release = () => undefined as void
    held.set(
      method,
      new Promise<void>((resolve) => {
        release = resolve
      })
    )
    return () => {
      held.delete(method)
      release()
    }
  }
  return { ...server, client, domains: createDomainsClient(client), requests, hold }
}
