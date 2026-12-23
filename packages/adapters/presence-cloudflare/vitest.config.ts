import { defineConfig } from "vite-plus"
export default defineConfig({
  test: {
    fsModuleCachePath: "node_modules/.vitest-cache",
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Longer than `worker.test.ts` waits for a room in Cloudflare's runtime, which a busy machine slows down.
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // These run only in Cloudflare's runtime, which this process's coverage can't see into. `worker.test.ts` runs them
      // there.
      exclude: ["src/**/*.test.ts", "src/{cloudflare,durable-object,handler,namespace,room}.ts"],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 75 }
    }
  }
})
