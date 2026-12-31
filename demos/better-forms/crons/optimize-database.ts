import { defineScheduled } from "void"
import { optimizeDatabase } from "../src/server/optimizeDatabase.server"

export const cron = "0 3 * * *"

/** Keeps the database's counts current as its tables fill up. It skips the tables that changed little. */
export default defineScheduled(optimizeDatabase)
