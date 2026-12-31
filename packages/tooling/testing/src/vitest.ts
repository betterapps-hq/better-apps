import { resolve } from "node:path"
import { databaseKinds, kindVariable, type DatabaseKind } from "./kinds.js"

export { libraryTests } from "./libraryTests.js"

/** The modes that Vite and Vitest use by themselves. */
const ownModes = ["test", "development", "production", "benchmark"]

function kindOf(mode: string): DatabaseKind {
  const kind = databaseKinds.find((each) => each === mode)
  if (!kind && !ownModes.includes(mode)) {
    throw new Error(`There is no "${mode}" to test on. Use one of ${databaseKinds.join(", ")}.`)
  }
  return kind ?? "sqlite"
}

/** The part of Vitest's `test` settings that `databaseTests` fills in. */
export interface DatabaseTestSettings {
  testTimeout: number
  hookTimeout: number
  expect: { poll: { timeout: number } }
  env: Record<string, string>
  maxWorkers?: number
  globalSetup?: string[]
}

/**
 * Vitest's settings for tests that use `testDatabase()`, so that `vp test run --mode postgres` runs them on Postgres, and
 * the same for `d1`, `neon` and `mysql`. Without a mode they run on SQLite in memory.
 */
export function databaseTests(mode: string): DatabaseTestSettings {
  const kind = kindOf(mode)
  const env = { [kindVariable]: kind }
  // No test checks speed, so the limits only end one that hangs. The defaults, which are 5 and 10 seconds, and 1 for
  // `expect.poll`, can run out on a busy computer.
  const expect = { poll: { timeout: 20_000 } }
  if (kind === "sqlite") {
    return { testTimeout: 30_000, hookTimeout: 30_000, expect, env }
  }
  return {
    testTimeout: 120_000,
    hookTimeout: 60_000,
    expect,
    env,
    // Each file that runs at the same time has databases and connections of its own.
    maxWorkers: 8,
    ...(kind === "d1" ? {} : { globalSetup: [resolve(import.meta.dirname, "startServer.js")] })
  }
}
