import { tz } from "@date-fns/tz"
import { getCookie } from "@tanstack/react-start/server"
import { startOfDay, subDays } from "date-fns"
import { timeZoneCookie } from "../lib/timeZoneCookie"

/** The time zone of the browser asking, which its first page saves in a cookie. */
export function requestTimeZone(): string {
  try {
    const saved = decodeURIComponent(getCookie(timeZoneCookie) ?? "")
    return new Intl.DateTimeFormat("en", { timeZone: saved || "UTC" }).resolvedOptions().timeZone
  } catch {
    return "UTC"
  }
}

/** When today began for whoever is asking. */
export const startOfToday = (): Date => lastDays(1)[0]!

/** When each of the last days began for whoever is asking, today last. A day isn't always 24 hours. */
export function lastDays(days: number): Date[] {
  const today = startOfDay(Date.now(), { in: tz(requestTimeZone()) })
  return Array.from({ length: days }, (_, at) => new Date(subDays(today, days - 1 - at).getTime()))
}
