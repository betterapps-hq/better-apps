export const secondMs = 1000
export const minuteMs = 60 * secondMs
export const hourMs = 60 * minuteMs
export const dayMs = 24 * hourMs

/** How much longer a wait can be than `retryDelays` says, so everything doesn't go to a receiver in the same second. */
export const longestJitter = 0.1

/** The longest that tries with these waits between them take, with an hour to spare for the requests and the job. */
export const longestScheduleMs = (retryDelaysMs: readonly number[]): number =>
  retryDelaysMs.reduce((sum, delay) => sum + delay * (1 + longestJitter), hourMs)

/** The moment that's some time after another. */
export const after = (date: Date, ms: number): Date => new Date(date.getTime() + ms)

export const latestOf = (one: Date, other: Date): Date => (one >= other ? one : other)
