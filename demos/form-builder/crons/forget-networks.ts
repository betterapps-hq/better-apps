import { defineScheduled } from "void"
import { forgetNetworks } from "../src/server/sendingLimit.server"

export const cron = "30 * * * *"

/** Keeps the promise on the privacy page: where an answer was sent from is gone within the hour or so. */
export default defineScheduled(forgetNetworks)
