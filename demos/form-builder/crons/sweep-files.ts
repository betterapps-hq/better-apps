import { defineScheduled } from "void"
import { app } from "../src/server/app.server"

export const cron = "*/15 * * * *"

/** Removes uploads that never finished, a few pages at a time so a run stays within a Worker's query limit. */
export default defineScheduled(async () => {
  for (let page = 0; page < 3; page += 1) {
    if ((await app.api.attachments.sweep()).done) {
      return
    }
  }
})
