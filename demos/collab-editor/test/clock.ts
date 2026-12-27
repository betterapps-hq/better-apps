// The time in tests. It starts at the same moment in each one and runs at its usual speed, and a test can skip ahead.
import { vi } from "vite-plus/test"

/** When every test starts: a Tuesday, at eleven in the morning in London. */
export const now = new Date("2026-05-12T10:00:00Z")

export function startClock(): void {
  vi.useFakeTimers({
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
  })
}

/** Skips ahead, and runs what was going to happen in that time. */
export async function pass(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
}

export const second = 1000
export const minute = 60 * second
export const hour = 60 * minute
export const day = 24 * hour
