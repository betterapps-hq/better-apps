import { env } from "."
import { SocketResponse, WebSocketPair, WebSocketRequestResponsePair } from "./sockets"

/** Gives this process a Worker's globals, and the site its settings. */
export function installWorker(): void {
  Object.assign(env, {
    // Where the site answers.
    VITE_PAGES_URL: "https://pages.localhost"
  })
  Object.assign(globalThis, {
    Response: SocketResponse,
    WebSocketPair,
    WebSocketRequestResponsePair
  })
}
