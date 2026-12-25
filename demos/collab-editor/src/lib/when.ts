// When something happened, in as few words as each place has room for.

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

/** How many midnights ago a time was. */
const daysAgo = (at: Date, now: Date) =>
  Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / day)

const counted = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"} ago`

export const dayAndMonth = (at: Date) => at.toLocaleDateString("en-US", { month: "long", day: "numeric" })

/** In a sentence, such as "4 hours ago", "yesterday" or "on Monday". */
export function whenIn(at: Date, now: Date): string {
  const age = now.getTime() - at.getTime()
  const days = daysAgo(at, now)
  if (age < minute) {
    return "just now"
  }
  if (age < hour) {
    return counted(Math.floor(age / minute), "minute")
  }
  if (days === 0) {
    return counted(Math.floor(age / hour), "hour")
  }
  if (days === 1) {
    return "yesterday"
  }
  return `on ${days < 7 ? at.toLocaleDateString("en-US", { weekday: "long" }) : dayAndMonth(at)}`
}

/** Beside a name, such as "10:24", "Yesterday" or "December 3". */
export function whenAt(at: Date, now: Date): string {
  const days = daysAgo(at, now)
  if (days === 0) {
    return at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  }
  if (days === 1) {
    return "Yesterday"
  }
  return days < 7 ? at.toLocaleDateString("en-US", { weekday: "long" }) : dayAndMonth(at)
}

/** At the end of a line, such as "2 h" or "3 d". */
export function whenShort(at: Date, now: Date): string {
  const age = Math.max(0, now.getTime() - at.getTime())
  if (age < hour) {
    return `${Math.max(1, Math.floor(age / minute))} min`
  }
  return age < day ? `${Math.floor(age / hour)} h` : `${Math.floor(age / day)} d`
}
