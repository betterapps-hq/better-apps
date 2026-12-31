// The time that the site and its people have. It starts at the same moment in each test and story, runs at its usual speed,
// and can skip ahead. Tests and stories each bring a clock of their own.

/** When every test and story starts: a Tuesday, at eleven in the morning in London. */
export const now = new Date("2026-05-12T10:00:00Z")

export const second = 1000
export const minute = 60 * second
export const hour = 60 * minute
export const day = 24 * hour

export interface Clock {
  /** Starts at `now`. */
  start(): void
  set(time: Date | number): void
  /** Skips ahead, and runs what was going to happen in that time. */
  pass(ms: number): Promise<void>
}

let clock: Clock | undefined

export const bringClock = (given: Clock) => void (clock = given)

function currentClock(): Clock {
  if (!clock) {
    throw new Error("Bring a clock first, with bringClock().")
  }
  return clock
}

export const startClock = () => currentClock().start()
export const setTime = (time: Date | number) => currentClock().set(time)
export const pass = async (ms: number) => currentClock().pass(ms)
