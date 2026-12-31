import { dayAndMonth } from "../lib/when"

const dayMs = 24 * 60 * 60 * 1000

/** How long a link can work from now on, in days. */
export const linkDays = [1, 7, 30] as const

export const daysFromNow = (days: number, now = Date.now()) => new Date(now + days * dayMs)

/** When a link stops working, such as "January 17". */
export function expiryLabel(expiresAt: Date | null, now = Date.now()): string {
  if (!expiresAt) {
    return "Never"
  }
  return expiresAt.getTime() > now ? dayAndMonth(expiresAt) : "Expired"
}
