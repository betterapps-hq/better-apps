import type { UserConfig } from "vite-plus"

// Core, Drizzle and the CLI build before the testing package. This file also works directly from source.
/** Vitest defaults for a package. Include TSX for packages with React tests or source files. */
export function libraryTests({
  tsx = false,
  coverageInclude,
  coverageExclude = [],
  ...test
}: Omit<NonNullable<UserConfig["test"]>, "coverage"> & {
  tsx?: boolean
  coverageInclude?: string[]
  coverageExclude?: string[]
} = {}): UserConfig {
  const extension = tsx ? "{ts,tsx}" : "ts"
  const tests = `src/**/*.test.${extension}`
  return {
    test: {
      fsModuleCachePath: "node_modules/.vitest-cache",
      // A busy machine can take longer than the default five seconds.
      testTimeout: 30_000,
      environment: "node",
      include: [tests],
      ...test,
      coverage: {
        provider: "v8",
        include: coverageInclude ?? [`src/**/*.${extension}`],
        exclude: [tests, ...coverageExclude],
        thresholds: { lines: 85, statements: 85, functions: 85, branches: 75 }
      }
    }
  }
}
