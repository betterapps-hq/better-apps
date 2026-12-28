export const secondMs = 1000
export const minuteMs = 60 * secondMs
export const hourMs = 60 * minuteMs
export const dayMs = 24 * hourMs

/** The moment that's some time after another. */
export const after = (date: Date, ms: number): Date => new Date(date.getTime() + ms)

export const earliestOf = (one: Date, other: Date): Date => (one <= other ? one : other)
export const latestOf = (one: Date, other: Date): Date => (one >= other ? one : other)
