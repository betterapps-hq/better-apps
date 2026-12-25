import { defineScheduled } from "void"
import { app } from "../src/server/app.server"

export const cron = "* * * * *"

/** Delivers events again that a feature couldn't take the first time. */
export default defineScheduled(async () => {
  await app.deliverEvents()
})
