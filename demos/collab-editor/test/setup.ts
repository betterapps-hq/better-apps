// What the app has in every test: a clock that can skip ahead, a Worker's globals and settings, and server functions that
// run in this process.
import { setImmediate as nextTurn } from "node:timers/promises"
import { afterEach, vi } from "vite-plus/test"
import "../env"
import { bringClock, now } from "./clock"
import { isAnswering } from "./underWay"
import { closeEverything } from "./window"
import { installWorker } from "./workers/install"
import { SocketEnd } from "./workers/sockets"

/** Waits for what the site is answering, and for what pages ask it next because of that. */
async function siteIsDone(): Promise<void> {
  for (let quietTurns = 0; quietTurns < 3; quietTurns = isAnswering() ? 0 : quietTurns + 1) {
    await nextTurn()
  }
}

/** The most that the clock skips before the site gets to answer what was asked in that time. */
const stepMs = 250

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
    for (let left = ms; left > 0; left -= stepMs) {
      await vi.advanceTimersByTimeAsync(Math.min(left, stepMs))
      await siteIsDone()
    }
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
