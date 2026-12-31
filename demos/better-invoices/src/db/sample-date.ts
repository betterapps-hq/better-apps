/** The day the sample dates are written for. */
const writtenFor = Date.UTC(2026, 10, 6)

const dayLength = 24 * 60 * 60 * 1000
const daysSince = Math.floor((Date.now() - writtenFor) / dayLength)

/** Moves a sample date on to today, so what's late, due or new stays that way whenever the app first starts. */
export const sampleDate = (date: string) => new Date(Date.parse(date) + daysSince * dayLength)
