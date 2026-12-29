import { defineConfig } from "vite-plus"

const tests = "src/**/*.test.{ts,tsx}"
const pageTests = "src/**/*.page.test.tsx"

// The share dialog counts days where its reader is, so every computer reads them from the same place.
process.env.TZ = "Europe/London"

export default defineConfig({
  // The Buildkit packages find the app's own components the way they do in `vite.config.ts`.
  resolve: { dedupe: ["@buildkitgg/shadcn"] },
  test: {
    server: { deps: { inline: [/[@.]buildkit/] } },
    fsModuleCachePath: "node_modules/.vitest-cache",
    // No test here checks speed, so the limits only end one that hangs. A busy computer can take ten times as long as an
    // idle one, which needs a few seconds for the slowest.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // The app as it starts on someone's machine, with a database of its own for each test file.
    env: {
      DATABASE_FILE: ":memory:",
      BETTER_AUTH_URL: "https://better-invoices.localhost",
      // Amazon's own sample account, so the app offers queues there. No test reaches Amazon.
      AWS_ACCOUNT_ID: "444455556666",
      AWS_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
      AWS_SECRET_ACCESS_KEY: "the key of an account that only lives in a test",
      AWS_ROLE_TEMPLATE_URL: "https://better-invoices.s3.eu-west-1.amazonaws.com/role-template.json"
    },
    setupFiles: "test/setup.ts",
    // Tests leave styles out, so the page's stylesheet has no address, and React says so each time.
    onConsoleLog: (log) => !log.includes("was passed to the href attribute"),
    coverage: {
      provider: "v8",
      // All of the app, so a page that no test opens counts too.
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.{test,stories}.{ts,tsx}", "src/routeTree.gen.ts", "src/db/better-apps-schema.ts"],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 90 }
    },
    projects: [
      { extends: true, test: { name: "app", include: [tests], exclude: [pageTests] } },
      // Whole pages, at their addresses.
      {
        extends: true,
        test: {
          name: "pages",
          include: [pageTests],
          environment: "./test/browser.ts",
          environmentOptions: { happyDOM: { url: "https://better-invoices.localhost" } },
          setupFiles: ["test/setup.ts", "test/pageSetup.ts"]
        }
      }
    ]
  }
})
