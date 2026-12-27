import { fileURLToPath } from "node:url"
import type { IOptionalBrowserSettings } from "happy-dom"
import { defineConfig } from "vite-plus"

const tests = "src/**/*.test.{ts,tsx}"
const pageTests = "src/**/*.page.test.{ts,tsx}"
const cronTests = "crons/**/*.test.ts"

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Pages show times where their reader is, so every computer reads them from the same place.
process.env.TZ = "Europe/London"

// Nothing is loaded from the network. React waits for a page's styles, so they count as loaded.
const browserSettings: IOptionalBrowserSettings = {
  disableCSSFileLoading: true,
  handleDisabledFileLoadingAsSuccess: true
}

export default defineConfig({
  resolve: {
    alias: [
      { find: "@schema", replacement: fromHere("db/schema.ts") },
      // What a Worker has and Node doesn't, in memory.
      { find: "cloudflare:workers", replacement: fromHere("test/workers/index.ts") },
      { find: "void/db", replacement: fromHere("test/workers/db.ts") },
      // Void's part for the running app, without its build tools, as its plugin has it in `vite.config.ts`.
      { find: /^void$/, replacement: fileURLToPath(new URL("../handler/index.mjs", import.meta.resolve("void/db"))) },
      { find: /^void\/env$/, replacement: fileURLToPath(new URL("../env/public.mjs", import.meta.resolve("void/db"))) }
    ],
    // The Buildkit packages find the app's own components the way they do in `vite.config.ts`.
    dedupe: ["@buildkitgg/shadcn"]
  },
  test: {
    fsModuleCachePath: "node_modules/.vitest-cache",
    // No test here checks speed, so the limit only ends one that hangs. The default 5 seconds can run out on a busy
    // computer.
    testTimeout: 30_000,
    restoreMocks: true,
    setupFiles: "test/setup.ts",
    // These find `cloudflare:workers` or the app's own components only when they're loaded with the app.
    server: { deps: { inline: [/buildkit/, /partyserver/] } },
    // Tests leave styles out, so the page's stylesheet has no address, and React says so each time.
    onConsoleLog: (log) => !log.includes("was passed to the href attribute"),
    coverage: {
      provider: "v8",
      // All of the app, so a page that no test opens counts too.
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/routeTree.gen.ts"],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 90 }
    },
    projects: [
      { extends: true, test: { name: "app", include: [tests, cronTests], exclude: [pageTests] } },
      // Whole pages, at their addresses.
      {
        extends: true,
        test: {
          name: "pages",
          include: [pageTests],
          environment: "./test/environment.ts",
          environmentOptions: {
            happyDOM: { url: "https://pages.localhost", settings: browserSettings }
          },
          setupFiles: ["test/setup.ts", "test/pageSetup.ts"]
        }
      }
    ]
  }
})
