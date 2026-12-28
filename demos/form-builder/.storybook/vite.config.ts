// The app in Storybook, with its server and its database in the browser.
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { msw } from "msw/vite"
import { defineConfig } from "vite-plus"
import { appOrigin } from "../test/origins"
import { standIns } from "../test/standIns/plugin"

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  resolve: {
    // The Buildkit packages find the app's own components the way they do in the app's `vite.config.ts`.
    dedupe: ["@buildkitgg/shadcn"],
    alias: { "node:sqlite": here("sqlite.ts"), "node:zlib": here("zlib.ts") }
  },
  define: { "import.meta.env.VITE_FORMS_URL": JSON.stringify(appOrigin) },
  // SQLite finds its own `.wasm` file beside it. The other one imports what a stand-in is for.
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm", "@better-apps/tanstack-start"] },
  plugins: [standIns(), msw(), react({ compiler: true })]
})
