import { tz } from "@date-fns/tz"
import { differenceInCalendarDays, format, isSameDay, parse, subDays } from "date-fns"

/** Writes dates in one time zone, so the server and the browser write the same. */
export function datesIn(timeZone: string) {
  const zone = { in: tz(timeZone) }
  const write = (date: Date, pattern: string) => format(date, pattern, zone)

  /** Such as "Today", "Yesterday", or "Sunday" within the last week. */
  function near(date: Date, now: Date): string | null {
    const days = differenceInCalendarDays(now, date, zone)
    if (days === 0) {
      return "Today"
    }
    if (days === 1) {
      return "Yesterday"
    }
    return days > 1 && days < 7 ? write(date, "EEEE") : null
  }

  /** Such as "Today, 8:20 PM", "Thursday, 5:50 PM" or "January 10, 4:12 PM", for a time that was or that's to come. */
  function when(date: Date, now: Date): string {
    const days = differenceInCalendarDays(date, now, zone)
    const word = days === 1 ? "Tomorrow" : (near(date, now) ?? write(date, days > 1 && days < 7 ? "EEEE" : "MMMM d"))
    return `${word}, ${write(date, "h:mm a")}`
  }

  return {
    timeZone,
    /** Such as "6:42 PM". */
    time: (date: Date) => write(date, "h:mm a"),
    /** Such as "January 12". */
    day: (date: Date) => write(date, "MMMM d"),
    /** Such as "Dec 20". */
    shortDay: (date: Date) => write(date, "MMM d"),
    /** Such as "January 12, 6:42 PM". */
    moment: (date: Date) => write(date, "MMMM d, h:mm a"),
    when,
    /** The same inside a sentence, such as "today, 8:20 PM". */
    until: (date: Date, now: Date) => when(date, now).replace(/^To/, "to"),
    /** Such as "2027-01-12 18:42", which a spreadsheet reads as a date and sorts by. */
    sortable: (date: Date) => write(date, "yyyy-MM-dd HH:mm"),
    /** Such as "2027-01-12", to put answers in days. */
    dayKey: (date: Date) => write(date, "yyyy-MM-dd"),
    /** When a day began, such as "2027-01-12". */
    dayOf: (key: string) => new Date(parse(key, "yyyy-MM-dd", new Date(), zone).getTime()),
    /** Such as "2027-01-03" for nine days before January 12. */
    keyBefore: (date: Date, days: number) => write(subDays(date, days, zone), "yyyy-MM-dd"),
    /** The heading of a day, such as "Yesterday", "Sunday" or "Sunday, January 3". */
    heading: (date: Date, now: Date) => near(date, now) ?? write(date, "EEEE, MMMM d"),
    /** The heading of a day in a long list, such as "Today, January 12", "Yesterday" or "Sunday, January 10". */
    fullHeading(date: Date, now: Date): string {
      const word = near(date, now)
      return word === "Yesterday" ? word : `${word ?? write(date, "EEEE")}, ${write(date, "MMMM d")}`
    },
    /** Such as "today at 7:20 PM", "Friday" or "December 20". */
    ago(date: Date, now: Date): string {
      const word = near(date, now)
      if (word === "Today") {
        return `today at ${write(date, "h:mm a")}`
      }
      return word === "Yesterday" ? "yesterday" : (word ?? write(date, "MMMM d"))
    },
    /** How many days a time is after an earlier one, by the calendar. */
    daysBetween: (earlier: Date, later: Date) => differenceInCalendarDays(later, earlier, zone),
    isSameDay: (one: Date, other: Date) => isSameDay(one, other, zone)
  }
}

export type DatesIn = ReturnType<typeof datesIn>
