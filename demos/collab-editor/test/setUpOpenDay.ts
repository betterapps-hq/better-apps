import { beforeEach } from "vite-plus/test"
import { openDay, startOpenDay } from "./openDay"

/** Starts the site afresh before each test of a file, with everyone in the space and no pages. */
export function setUpOpenDay() {
  beforeEach(async () => {
    await startOpenDay()
  })
  return openDay
}
