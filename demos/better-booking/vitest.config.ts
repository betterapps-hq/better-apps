import { defineConfig } from "vite-plus"
import { standIns } from "./test/standIns/plugin"

const tests = "src/**/*.test.{ts,tsx}"
const pageTests = "src/**/*.page.test.tsx"
const d1Tests = "src/**/*.d1.test.ts"

// Pages show times where their reader is, so every computer reads them from the same place.
process.env.TZ = "Europe/London"

export default defineConfig({
  test: {
    fsModuleCachePath: "node_modules/.vitest-cache",
    // No test here checks speed, so the limit only ends one that hangs. The default 5 seconds can run out on a busy
    // computer.
    testTimeout: 30_000,
    // Tests leave styles out, so the page's stylesheet has no address, and React says so each time.
    onConsoleLog: (log) => !log.includes("was passed to the href attribute"),
    coverage: {
      provider: "v8",
      // All of the app, so a page that no test opens counts too.
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.{test,stories}.{ts,tsx}", "src/routeTree.gen.ts"],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 90 }
    },
    projects: [
      { extends: true, test: { name: "app", include: [tests], exclude: [pageTests, d1Tests] } },
      // Whole pages, at their addresses.
      {
        extends: true,
        // The Buildkit packages find the app's own components the way they do in `vite.config.ts`.
        resolve: { dedupe: ["@buildkitgg/shadcn"] },
        plugins: [standIns()],
        test: {
          name: "pages",
          include: [pageTests],
          environment: "happy-dom",
          env: { VITE_BOOKING_URL: "http://booking.localhost" },
          environmentOptions: { happyDOM: { url: "http://booking.localhost" } },
          setupFiles: "test/pageSetup.ts",
          server: { deps: { inline: [/[@.]buildkit/] } }
        }
      },
      // Through Void, on a local D1 database. It's much slower, so these only have what needs real accounts.
      {
        extends: "./vite.config.ts",
        test: { name: "d1", include: [d1Tests], testTimeout: 60_000, hookTimeout: 60_000 }
      }
    ]
  }
})
