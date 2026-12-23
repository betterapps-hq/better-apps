import { defineConfig } from "void/config"

// A Void platform doesn't run a framework app's own Durable Objects, so only a Cloudflare account gets the room classes.
const direct = process.env.DEPLOY_TARGET === "cloudflare"

export default defineConfig({
  worker: { compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"] },
  cloudflare: {
    name: "better-apps-collab-editor-demo",
    main: direct ? "./src/worker.ts" : undefined,
    durable_objects: direct
      ? {
          bindings: [
            { name: "PRESENCE_ROOM", class_name: "PresenceRoom" },
            { name: "LETTER_ROOM", class_name: "LetterRoom" }
          ]
        }
      : undefined,
    migrations: direct
      ? [
          { tag: "presence-v1", new_sqlite_classes: ["PresenceRoom"] },
          { tag: "letters-v1", new_sqlite_classes: ["LetterRoom"] }
        ]
      : undefined
  }
})
