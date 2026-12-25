import { format, nextMonday, addDays } from "date-fns"

/** The days of a week, the way calendars write them in a rule. */
export const weekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const

export type Weekday = (typeof weekdays)[number]

/** Such as "MO". */
export const weekdayOf = (day: Date) => format(day, "iiiiii").toUpperCase() as Weekday

const monday = nextMonday(new Date(2027, 0, 1))

/** Such as "Monday". */
export const weekdayName = (day: Weekday) => format(addDays(monday, weekdays.indexOf(day)), "EEEE")
