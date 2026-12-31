import { defineConfig } from "vite-plus"
import { appOrigin } from "./test/origins"
import { standIns } from "./test/standIns/plugin"

const tests = "src/**/*.test.{ts,tsx}"
const pageTests = "src/**/*.page.test.tsx"
const d1Tests = "src/**/*.d1.test.ts"

// Pages show times where their reader is, so every computer reads them from the same place.
process.env.TZ = "Europe/London"

export default defineConfig({
  // The Buildkit packages find the app's own components the way they do in `vite.config.ts`.
  resolve: { dedupe: ["@buildkitgg/shadcn"] },
  test: {
    fsModuleCachePath: "node_modules/.vitest-cache",
    // No test here checks speed, so the limit only ends one that hangs. The default 5 seconds can run out on a busy
    // computer, and a whole page takes much longer on GitHub's.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: { VITE_FORMS_URL: appOrigin },
    // Tests leave styles out, so the page's stylesheet has no address, and React says so each time.
    onConsoleLog: (log) => !log.includes("was passed to the href attribute"),
    // These find what they import through Vite: the app's own components, and the stand-ins for TanStack Start.
    server: { deps: { inline: [/[@.]buildkit/, /tanstack-start/] } },
    coverage: {
      provider: "v8",
      // All of the app, so a page that no test opens counts too.
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.{test,stories}.{ts,tsx}", "src/routeTree.gen.ts"],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 90 }
    },
    projects: [
      {
        extends: true,
        plugins: [standIns()],
        test: { name: "app", include: [tests], exclude: [pageTests, d1Tests] }
      },
      // Whole pages, at their addresses.
      {
        extends: true,
        plugins: [standIns()],
        test: {
          name: "pages",
          include: [pageTests],
          environment: "./test/pageEnvironment.ts",
          environmentOptions: { happyDOM: { url: appOrigin } },
          setupFiles: "test/pageSetup.ts"
        }
      },
      // Through Void, on a local D1 database. It's much slower, so these only have what needs the real one.
      {
        extends: "./vite.config.ts",
        test: { name: "d1", include: [d1Tests], testTimeout: 60_000, hookTimeout: 60_000 }
      }
    ]
  }
})
