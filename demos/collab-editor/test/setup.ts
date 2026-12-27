// What the app has in every test: a Worker's globals and settings, and server functions that run in this process.
import { vi } from "vite-plus/test"
import "../env"
import { env } from "./workers"
import { SocketEnd, SocketResponse, WebSocketPair, WebSocketRequestResponsePair } from "./workers/sockets"

Object.assign(env, {
  // Where the site answers.
  VITE_PAGES_URL: "https://pages.localhost",
  // Void reads who emails come from here.
  __VOID_EMAIL_FROM: "Better Pages <pages@betterpages.example>"
})

Object.assign(globalThis, {
  Response: SocketResponse,
  WebSocket: SocketEnd,
  WebSocketPair,
  WebSocketRequestResponsePair
})

vi.mock("@tanstack/react-start", async (importActual) => {
  const { createServerFn } = await import("./serverFunctions")
  return { ...(await importActual<object>()), createServerFn }
})
// The entry that TanStack Start builds. Tests ask the app's own routes.
vi.mock("@tanstack/react-start/server-entry", () => ({ default: {} }))
