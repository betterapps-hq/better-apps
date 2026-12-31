// The app's pages in Storybook, without its server. A studio in the browser answers them.
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { msw } from "msw/vite"
import { defineConfig } from "vite-plus"
import { standIns } from "../test/standIns/plugin"

export default defineConfig({
  resolve: {
    // The Buildkit packages find the app's own components the way they do in the app's `vite.config.ts`.
    dedupe: ["@buildkitgg/shadcn"],
    alias: { "node:sqlite": fileURLToPath(new URL("sqlite.ts", import.meta.url)) }
  },
  define: { "import.meta.env.VITE_BOOKING_URL": JSON.stringify("http://booking.localhost") },
  // It finds its own `.wasm` file beside it.
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  plugins: [standIns(), msw(), react({ compiler: true })]
})
