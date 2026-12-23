// A browser's view of the test app: a Better Apps client whose fetch goes straight to `app.handler`, and the presence
// client on top of it, connected to the test app's own rooms.
import { createBetterAppsClient } from "better-apps/client"
import { createPresenceClient } from "../src/client.js"
import type { setup, Visitor } from "./app.js"

/** What stands between a page and the server. */
export interface Network {
  /** What each call to the server does instead, such as fail. */
  fail: (() => Response | Promise<Response>) | null
}

export function browser(server: ReturnType<typeof setup>, visitor: Visitor) {
  const { app, live, headersOf } = server
  const network: Network = { fail: null }
  const sockets: InstanceType<typeof live.WebSocket>[] = []
  let person = visitor
  let joins = 0
  class WebSocket extends live.WebSocket {
    constructor(url: string, protocols: string[]) {
      super(url, protocols)
      sockets.push(this)
    }
  }
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    fetch: async (url, init) => {
      joins += 1
      if (network.fail) {
        return network.fail()
      }
      const headers = new Headers(init.headers)
      for (const [name, value] of Object.entries(headersOf(person))) {
        headers.set(name, value)
      }
      return app.handler(new Request(url, { ...init, headers }))
    }
  })
  return {
    client,
    network,
    presence: createPresenceClient(client, { WebSocket }),
    /** Every connection this browser opened, the latest last. */
    sockets,
    joins: () => joins,
    /** Changes who's there without the page knowing, as signing out does. */
    become: (next: Visitor) => void (person = next)
  }
}
