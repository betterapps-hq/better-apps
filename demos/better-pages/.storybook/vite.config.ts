// Collaboration stories supply sample documents and readers at the UI boundary.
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
      { find: "./workerRooms", replacement: fromHere("standIns/roomData.ts") },
      { find: "./documents.server", replacement: fromHere("standIns/roomData.ts") },
      { find: "../text/usePageText", replacement: fromHere("standIns/roomViews.ts") },
      { find: "../people/useRoom", replacement: fromHere("standIns/roomViews.ts") },
      { find: "./useRoom", replacement: fromHere("standIns/roomViews.ts") },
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
  // SQLite finds its .wasm file beside it.
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  plugins: [msw(), react({ compiler: true })]
})
