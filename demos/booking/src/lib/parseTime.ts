import { timeAt } from "./dates"

/**
 * A time someone wrote, such as "9", "9:30 am", "5pm" or "17:00", as `HH:MM`, or `null` when it isn't one. Without AM or
 * PM, 7 to 11 are in the morning and 12 to 6 in the afternoon.
 */
export function parseTime(text: string): string | null {
  const found = /^(\d{1,2})(?:[:.]?([0-5]\d))?\s*([ap])?\.?(?:m\.?)?$/i.exec(text.trim())
  if (!found) {
    return null
  }
  const [, hours = "", minutes = "0", half] = found
  const hour = Number(hours)
  if (hour > 23 || (half && (hour < 1 || hour > 12))) {
    return null
  }
  if (half) {
    return timeAt(((hour % 12) + (half.toLowerCase() === "p" ? 12 : 0)) * 60 + Number(minutes))
  }
  return timeAt((hour > 0 && hour < 7 && hours.length === 1 ? hour + 12 : hour) * 60 + Number(minutes))
}
