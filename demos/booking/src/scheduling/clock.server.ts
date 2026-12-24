import { env } from "void/env"
import { localTime } from "../lib/dates"

/** The time zone every studio is in. The real feature gives each schedule its own. */
export const timeZone = "Europe/London"

/** The moment it is, or the one `BOOKING_NOW` stopped the clock at. */
export function currentMoment(): Date {
  const stopped = env.BOOKING_NOW ? new Date(env.BOOKING_NOW) : null
  return stopped && !Number.isNaN(stopped.getTime()) ? stopped : new Date()
}

/** The studio's local time, such as `2027-01-12T14:50`. */
export const localNow = () => localTime(currentMoment(), timeZone)
