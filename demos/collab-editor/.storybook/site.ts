// Everything the site needs in place before any of it loads.
import "./allHeaders"
import { env } from "../test/workers"
import { installWorker } from "../test/workers/install"
import { StorySocket } from "./webSocket"

installWorker()
// Both ends of a page's connection hold on to the one that's there when they load.
globalThis.WebSocket = StorySocket
Object.assign(env, {
  // Nobody else can reach a story's site, so these keep nothing secret.
  BETTER_AUTH_SECRET: "the secret of a site that only lives in a story",
  ATTACHMENTS_SECRET: "another secret of a site that only lives in a story",
  PAGES_DEMO: "true"
})
