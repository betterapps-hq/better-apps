/// <reference types="node" />
// Where the demos and the website answer on your machine. See docs/demo-addresses.md.
import { defineConfig } from "@buildkitgg/dev-domains"

// Short links on `btap.app` and customers' own domains open under a demo's name, such as `btap.app.booking.localhost`.
// The proxy only routes those when it starts with this setting, which dev-domains passes on but has no option for.
process.env.PORTLESS_WILDCARD = "1"

/** A demo at `https://{name}.localhost`, and at `https://{name}-{worktree}.localhost` in a linked worktree. */
const demo = (name: string, folder: string, urlVariable: string, command: "dev" | "preview" = "dev") => ({
  cwd: `demos/${folder}`,
  command: ["vp", command],
  framework: "vite" as const,
  primaryName: name,
  name: `${name}-{worktree}`,
  env: { [urlVariable]: "{origin}" }
})

export default defineConfig({
  project: "better-apps",
  packageManager: "pnpm",
  // Browsers find names under `localhost` by themselves.
  proxy: { syncHosts: false },
  endpoints: {
    example: demo("better-invoices", "example", "BETTER_AUTH_URL"),
    "example-preview": demo("better-invoices-preview", "example", "BETTER_AUTH_URL", "preview"),
    pages: demo("pages", "collab-editor", "VITE_PAGES_URL"),
    booking: demo("booking", "booking", "VITE_BOOKING_URL"),
    website: {
      cwd: "apps/website",
      command: ["astro", "dev"],
      framework: "vite",
      primaryName: "better-apps",
      name: "better-apps-{worktree}"
    }
  }
})
