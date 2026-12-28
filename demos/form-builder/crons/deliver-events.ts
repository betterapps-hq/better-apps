import { defineScheduled } from "void"
import { demoReady } from "../src/demo/demo.server"
import { app } from "../src/server/app.server"

export const cron = "* * * * *"

/**
 * Delivers events that wait for their time, such as a domain's next check. It waits for the sample café, and for the
 * records of pretend domains, which a restart forgets.
 */
export default defineScheduled(async () => {
  await demoReady()
  await app.deliverEvents()
})
