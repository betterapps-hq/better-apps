// Stands in for `src/sleep.ts` in tests, with
// `vi.mock("./sleep.js", async () => import("../test/sleep.js"))`.
import { travel } from "./app.js"
import { createLatch } from "./receivers.js"

let held: Promise<void> | undefined

/** Moves the clock on instead of waiting. */
export const sleep = async (ms: number): Promise<void> => {
  await held
  travel(Math.max(ms, 0))
}

/** Keeps whoever sleeps asleep until the test calls what this returns, so other things can happen meanwhile. */
export function holdSleep(): () => void {
  const latch = createLatch()
  held = latch.opened
  return () => {
    held = undefined
    latch.open()
  }
}
