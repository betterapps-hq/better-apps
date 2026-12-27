import { fileURLToPath } from "node:url"
import { defineConfig, mergeConfig } from "vite-plus"
import viteConfig from "./vite.config"

export default mergeConfig(
  viteConfig,
  defineConfig({
    resolve: { alias: { "cloudflare:workers": fileURLToPath(new URL("tests/workers.ts", import.meta.url)) } },
    test: {
      fsModuleCachePath: "node_modules/.vitest-cache",
      include: ["tests/**/*.test.ts"],
      server: { deps: { inline: [/partyserver/, /presence-cloudflare/, /void\/dist\/(?!testing)/] } },
      // Longer than a test waits for a room in Cloudflare's runtime, which a busy computer slows down.
      testTimeout: 30_000,
      hookTimeout: 60_000,
      coverage: {
        provider: "v8",
        // All of the app. The classes of its rooms are Better Pages' and the presence package's, which have their own.
        include: ["*.ts", "routes/**/*.ts", "durable-objects/**/*.ts"],
        exclude: ["*.config.ts"],
        thresholds: { lines: 90, statements: 90, functions: 90, branches: 90 }
      }
    }
  })
)
