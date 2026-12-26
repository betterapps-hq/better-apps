// A browser's view of the test app: a Better Apps client whose fetch goes straight to `app.handler`, and the presence
// client on top of it, connected to the test app's own rooms.
import { createBetterAppsClient } from "better-apps/client"
import { createPresenceClient } from "../src/client.js"
import { presenceHttp } from "../src/http.js"
import type { setup, Visitor } from "./app.js"

/** What stands between a page and the server. */
export interface Network {
  /** What each call to the server does instead, such as fail. */
  fail: (() => Response | Promise<Response>) | null
  /** Whether new connections never open. */
  isStuck: boolean
}

export function browser(server: ReturnType<typeof setup>, visitor: Visitor) {
  const { app, live, headersOf } = server
  const network: Network = { fail: null, isStuck: false }
  const sockets: InstanceType<typeof live.WebSocket>[] = []
  let person = visitor
  let joins = 0
  let held: Promise<void> | null = null
  class WebSocket extends live.WebSocket {
    constructor(url: string, protocols: string[]) {
      super(url, network.isStuck ? [] : protocols)
      if (network.isStuck) {
        this.addEventListener("close", (event) => event.stopImmediatePropagation(), { once: true })
      }
      sockets.push(this)
    }
  }
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    http: { presence: presenceHttp },
    fetch: async (url, init) => {
      joins += 1
      if (network.fail) {
        return network.fail()
      }
      const headers = new Headers(init.headers)
      for (const [name, value] of Object.entries(headersOf(person))) {
        headers.set(name, value)
      }
      const answer = await app.handler(new Request(url, { ...init, headers }))
      await held
      return answer
    }
  })
  return {
    client,
    network,
    presence: createPresenceClient(client, { WebSocket }),
    /** Every connection this browser opened, the latest last. */
    sockets,
    joins: () => joins,
    /** Keeps the server's answers from the page, until the function it returns is called. */
    hold: () => {
      let release: (() => void) | undefined
      held = new Promise((resolve) => (release = resolve))
      return () => {
        held = null
        release?.()
      }
    },
    /** Changes who's there without the page knowing, as signing out does. */
    become: (next: Visitor) => void (person = next)
  }
}
