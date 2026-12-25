import { defineConfig } from "void/config"

// A Void platform doesn't run a framework app's own Durable Objects, so only a Cloudflare account gets the room classes.
const direct = process.env.DEPLOY_TARGET === "cloudflare"

export default defineConfig({
  worker: { compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"] },
  cloudflare: {
    name: "better-apps-collab-editor-demo",
    main: direct ? "./src/worker.ts" : undefined,
    // Void's local email inbox takes emails through the static files' binding.
    assets: { binding: "ASSETS" },
    durable_objects: direct
      ? {
          bindings: [
            { name: "PRESENCE_ROOM", class_name: "PresenceRoom" },
            { name: "PAGE_ROOM", class_name: "PageRoom" }
          ]
        }
      : undefined,
    migrations: direct
      ? [
          { tag: "presence-v1", new_sqlite_classes: ["PresenceRoom"] },
          { tag: "pages-v1", new_sqlite_classes: ["PageRoom"] }
        ]
      : undefined
  },
  // Who invitations come from. On your machine they stay in Void's local inbox, so any address does. To deploy, set one
  // on a domain in your Cloudflare account.
  email: { from: process.env.PAGES_EMAIL_FROM ?? "Better Pages <pages@betterpages.example>" }
})
