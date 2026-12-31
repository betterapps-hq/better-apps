import { afterAll, beforeAll, beforeEach } from "vite-plus/test"
import { newBrowser } from "./browser"
import { startClock } from "./clock"
import { addSamples, startOver } from "./samples"

/** Has each test in a file start with the sample café, in a new browser. */
export function startWithSamples(): void {
  beforeAll(addSamples)
  beforeEach(() => {
    startOver()
    newBrowser()
  })
  afterAll(startClock)
}
