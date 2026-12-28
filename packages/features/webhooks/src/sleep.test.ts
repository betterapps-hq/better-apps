import { expect, it } from "vite-plus/test"
import { sleep } from "./sleep.js"

it("waits for some time", async () => {
  const start = performance.now()
  await sleep(20)
  expect(performance.now() - start).toBeGreaterThanOrEqual(15)
})
