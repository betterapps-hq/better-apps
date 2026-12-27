// What the app has in every test: a clock that can skip ahead, a Worker's globals and settings, and server functions that
// run in this process.
import { afterEach, vi } from "vite-plus/test"
import "../env"
import { bringClock, now } from "./clock"
import { closeEverything } from "./window"
import { installWorker } from "./workers/install"
import { SocketEnd } from "./workers/sockets"

bringClock({
  start: () =>
    void vi.useFakeTimers({
      now,
      shouldAdvanceTime: true,
      toFake: [
        "Date",
        "performance",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "requestAnimationFrame",
        "cancelAnimationFrame"
      ]
    }),
  set: (time) => void vi.setSystemTime(time),
  pass: async (ms) => {
    await vi.advanceTimersByTimeAsync(ms)
  }
})
installWorker()
Object.assign(globalThis, { WebSocket: SocketEnd })
afterEach(closeEverything)

vi.mock("@tanstack/react-start", async (importActual) => {
  const { createServerFn } = await import("./serverFunctions")
  return { ...(await importActual<object>()), createServerFn }
})
// The entry that TanStack Start builds. Tests ask the app's own routes.
vi.mock("@tanstack/react-start/server-entry", () => ({ default: {} }))
