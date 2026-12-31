// A fixed locale and time zone, so the server and the browser render the same text.
const locale = "en-US"

/** Formats an amount in the currency's minor unit, such as cents. */
export function formatMoney(amount: number, currency: string) {
  const format = new Intl.NumberFormat(locale, { style: "currency", currency })
  return format.format(amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2))
}

/** Formats a `YYYY-MM-DD` calendar date. */
export function formatDate(date: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`))
}

/** Formats a `YYYY-MM-DD` calendar date as only its month, such as "December 2026". */
export function formatMonth(date: string) {
  const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" })
  return month.format(new Date(`${date}T00:00:00Z`))
}

/** Formats a moment in UTC, and says so. */
export function formatTime(time: Date) {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short"
  }).format(time)
}

/** Formats a moment as only its day, such as "Dec 23", in UTC as `formatTime` does. */
export const formatDay = (time: Date) =>
  time.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })

/** The day a moment is on in UTC, as `YYYY-MM-DD`. */
export const dayOf = (time: Date) => time.toISOString().slice(0, 10)

/** Formats a moment as only its time while it's today, and with its day otherwise, such as "Dec 26 at 9:12 AM UTC". */
export function formatMoment(time: Date, now = new Date()) {
  const clock = time.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short"
  })
  return dayOf(time) === dayOf(now) ? clock : `${formatDay(time)} at ${clock}`
}

const dayMs = 24 * 60 * 60_000
const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" })

/** How long ago something was, such as "2 minutes ago" or "yesterday". What's older has its day, such as "Dec 19, 2026". */
export function formatAgo(time: Date, now = new Date()) {
  const minutes = Math.floor((Number(now) - Number(time)) / 60_000)
  if (minutes < 1) {
    return "just now"
  }
  if (minutes < 60) {
    return relative.format(-minutes, "minute")
  }
  if (minutes < 24 * 60) {
    return relative.format(-Math.floor(minutes / 60), "hour")
  }
  return dayOf(time) === dayOf(new Date(Number(now) - dayMs)) ? relative.format(-1, "day") : formatDate(dayOf(time))
}

/**
 * An address as people write it, such as `btap.app/s/k3Jd9xQa`, without the protocol and the parts that only your machine
 * needs. An organization's subdomain keeps its whole address.
 */
export const shownAddress = (address: string) =>
  address.replace(/^https?:\/\//, "").replace(/^(.+\.[^.]+)\.[^.]+\.localhost(:\d+)?(?=\/|$)/, "$1")

/** Totals amounts per currency, largest first, so mixed currencies are never added together. */
export function totalsByCurrency(items: readonly { amount: number; currency: string }[]) {
  const totals = new Map<string, number>()
  for (const { amount, currency } of items) {
    totals.set(currency, (totals.get(currency) ?? 0) + amount)
  }
  return [...totals].sort(([, a], [, b]) => b - a).map(([currency, amount]) => ({ currency, amount }))
}

/** A count of things in words, such as "1 invoice" or "3 invoices". */
export function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`
}

/** A file's size, such as "820 bytes", "14 KB" or "2.5 MB". */
export function formatSize(bytes: number) {
  if (bytes < 1024) {
    return plural(bytes, "byte", "bytes")
  }
  const [amount, unit] = bytes < 1024 * 1024 ? [bytes / 1024, "KB"] : [bytes / (1024 * 1024), "MB"]
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(amount)} ${unit}`
}
