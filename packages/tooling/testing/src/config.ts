import { resolve } from "node:path"
import { databaseKinds, kindVariable, type DatabaseKind } from "./kinds.js"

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
  env: Record<string, string>
  maxWorkers?: number
  globalSetup?: string[]
}

/**
 * Vitest's settings for tests that use `testDatabase()`, so that `vp test run --mode postgres` runs them on Postgres, and
 * the same for `d1` and `mysql`. Without a mode they run on SQLite in memory.
 */
export function databaseTests(mode: string): DatabaseTestSettings {
  const kind = kindOf(mode)
  const env = { [kindVariable]: kind }
  // No test checks speed, so the limits only end one that hangs. The defaults, 5 and 10 seconds, can run out on a busy
  // computer.
  if (kind === "sqlite") {
    return { testTimeout: 30_000, hookTimeout: 30_000, env }
  }
  return {
    testTimeout: 120_000,
    hookTimeout: 60_000,
    env,
    // Each file that runs at the same time has databases and connections of its own.
    maxWorkers: 8,
    ...(kind === "d1" ? {} : { globalSetup: [resolve(import.meta.dirname, "startServer.js")] })
  }
}
