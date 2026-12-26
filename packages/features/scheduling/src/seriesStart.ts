// How something that repeats starts, from what someone typed. Saving it and showing its dates before that both come
// through here, so a form never shows dates that it wouldn't get. It runs in a browser too.
import { refuseInput } from "./errors.js"
import { asPicked, localTimeAt, readLocalTime } from "./localTime.js"
import { plannedDates, readRule, writeRule, type DateRange, type Planned, type Repeat } from "./recurrence.js"

/** The moment that something starts at, when that can be a local time. */
export function readStart(startTime: Date | string, timeZone: string): Date {
  return startTime instanceof Date
    ? startTime
    : (readLocalTime(startTime, timeZone) ??
        refuseInput("That time doesn't exist on that day, since the clocks change.", ["startTime"]))
}

type NewRepeat = Omit<Repeat, "startTime"> & { startTime: Date }

/** What it repeats by, its first date, and the rest of its dates. */
type SeriesStart = { repeat: Repeat; first: Planned; datesOf: (range: DateRange) => Planned[] }

/** Works out how something repeats, or refuses a rule that doesn't fit when it starts. */
export function readRepeat({ recurrence, startTime, timeZone, excludedDates }: NewRepeat): SeriesStart {
  const read = readRule(recurrence)
  if ("problem" in read) {
    return refuseInput(read.problem, ["recurrence"])
  }
  const repeat = {
    recurrence: writeRule(read.rule),
    startTime: localTimeAt(startTime, timeZone),
    timeZone,
    excludedDates
  }
  const firstDay = repeat.startTime.slice(0, 10)
  if (excludedDates?.includes(firstDay)) {
    return refuseInput("The first date can't be left out. Start on a later one.", ["excludedDates"])
  }
  const datesOf = (range: DateRange) =>
    plannedDates(repeat, range).map((one) => ({ ...one, startTime: asPicked(one.startTime, startTime, timeZone) }))
  const [first] = datesOf({ most: 1 })
  if (first?.date !== firstDay) {
    return refuseInput("The `recurrence` has to include the day of the `startTime`.", ["recurrence"])
  }
  return { repeat, first, datesOf }
}
