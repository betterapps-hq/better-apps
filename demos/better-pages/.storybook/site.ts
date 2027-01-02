// Everything the site needs in place before any of it loads.
import "./allHeaders"
import { env } from "../test/workers"

Object.assign(env, {
  VITE_PAGES_URL: "https://pages.localhost",
  // Nobody else can reach a story's site, so these keep nothing secret.
  BETTER_AUTH_SECRET: "the secret of a site that only lives in a story",
  ATTACHMENTS_SECRET: "another secret of a site that only lives in a story",
  PAGES_DEMO: "true"
})
