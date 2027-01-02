import { isHosted } from "./deployment-mode.ts"
export const hosted = isHosted(import.meta.env?.MODE)
const given = process.env.BETTER_AUTH_URL

/** Where the app answers. On your machine `dev-domains.config.ts` sets `BETTER_AUTH_URL`. */
export const appUrl = new URL(given ?? "https://better-invoices.localhost")

// The sample people's password and the app's secrets are in the repository, so anywhere else everyone could sign in.
// A built app could be on a server, so it has to be told where it is.
if (hosted) {
  if (appUrl.protocol !== "https:" || appUrl.origin !== process.env.BETTER_APPS_ORIGIN) {
    throw new Error("Set BETTER_AUTH_URL to the HTTPS origin of the hosted app.")
  }
} else if (!/(^|\.)localhost$/.test(appUrl.hostname) || (!given && process.env.NODE_ENV === "production")) {
  throw new Error("This example only runs on your own machine. Set BETTER_AUTH_URL to its address under localhost.")
}
