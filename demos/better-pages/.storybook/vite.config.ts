// The app in Storybook, with its server in the browser too, on a database and rooms that are kept in memory.
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { msw } from "msw/vite"
import { defineConfig } from "vite-plus"
import { aliases } from "../test/aliases"

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  resolve: {
    alias: [
      ...aliases,
      { find: "cloudflare:email", replacement: fromHere("standIns/cloudflareEmail.ts") },
      { find: "node:sqlite", replacement: fromHere("standIns/sqlite.ts") },
      { find: "node:async_hooks", replacement: fromHere("standIns/asyncHooks.ts") },
      { find: "@tanstack/react-start/server-entry", replacement: fromHere("standIns/startServerEntry.ts") },
      { find: "@tanstack/react-start/server", replacement: fromHere("standIns/startServer.ts") },
      { find: "@tanstack/react-start", replacement: fromHere("standIns/start.ts") }
    ],
    // The Buildkit packages find the app's own components the way they do in the app's `vite.config.ts`.
    dedupe: ["@buildkitgg/shadcn"]
  },
  // SQLite finds its `.wasm` file beside it. The others find a Worker's modules only when they're loaded with the app.
  optimizeDeps: {
    exclude: ["@sqlite.org/sqlite-wasm", "partyserver", "y-partyserver"],
    include: ["y-partyserver > lodash.debounce"]
  },
  plugins: [msw(), react({ compiler: true })]
})
