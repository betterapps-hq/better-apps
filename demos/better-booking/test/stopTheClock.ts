import { afterEach, beforeEach } from "vite-plus/test"
import { setClock, startClock } from "./clock"
import { opening } from "./studio"

/** Stops the clock on a Monday morning for each test in a file. Only `goTo` moves it. */
export function stopTheClock(): void {
  beforeEach(() => setClock(opening))
  afterEach(startClock)
}
