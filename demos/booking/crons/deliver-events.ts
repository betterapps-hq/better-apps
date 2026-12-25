import { defineScheduled } from "void"
import { app } from "../src/server/app.server"

export const cron = "* * * * *"

/** Delivers events that wait for later, such as domains' scheduled checks. */
export default defineScheduled(async () => {
  await app.deliverEvents()
})
