/** Select cases while collecting the suite. A skip inside a registered test still reaches the reporter. */
export function registerCases(enabled: boolean, register: () => void) {
  if (enabled) {
    register()
  }
}

export function registerBenchmark(register: () => void) {
  registerCases(process.env.BETTER_APPS_BENCH === "1", register)
}
