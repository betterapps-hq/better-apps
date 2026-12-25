// The rules that classes and appointments repeat by: an `RRULE` that says which days, in the standard format.
// See https://www.rfc-editor.org/rfc/rfc5545#section-3.3.10.
import { RRuleTemporal } from "rrule-temporal"
import {
  addDays,
  dateAt,
  isDate,
  minute,
  minutesOf,
  momentOf,
  startOfDay,
  weekdayOf,
  weekdays,
  type Weekday
} from "./localTime.js"

const frequencies = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]
/** The parts a rule can have, in the order they're written. */
const partNames = [
  "FREQ",
  "INTERVAL",
  "BYMONTH",
  "BYWEEKNO",
  "BYYEARDAY",
  "BYMONTHDAY",
  "BYDAY",
  "BYSETPOS",
  "WKST",
  "COUNT",
  "UNTIL"
] as const
type PartName = (typeof partNames)[number]
const wholeNumber = "[1-9]\\d{0,5}"
const upTo = (tens: string) => `[+-]?0?(?:${tens})`
/** What each part can say. The library takes a 32nd of the month, so it's checked here. */
const partValues: Record<PartName, { value: string; isList?: true }> = {
  FREQ: { value: frequencies.join("|") },
  INTERVAL: { value: wholeNumber },
  BYMONTH: { value: "0?[1-9]|1[0-2]", isList: true },
  BYWEEKNO: { value: upTo("[1-9]|[1-4]\\d|5[0-3]"), isList: true },
  BYYEARDAY: { value: upTo("0?[1-9]|[1-9]\\d|[12]\\d\\d|3[0-5]\\d|36[0-6]"), isList: true },
  BYMONTHDAY: { value: upTo("[1-9]|[12]\\d|3[01]"), isList: true },
  BYDAY: { value: `(?:${upTo("[1-9]|[1-4]\\d|5[0-3]")})?(?:${weekdays.join("|")})`, isList: true },
  BYSETPOS: { value: upTo("0?[1-9]|[1-9]\\d|[12]\\d\\d|3[0-5]\\d|36[0-6]"), isList: true },
  WKST: { value: weekdays.join("|") },
  COUNT: { value: wholeNumber },
  UNTIL: { value: "\\d{8}" }
}
const patterns = Object.fromEntries(
  Object.entries(partValues).map(([name, { value, isList }]) => [
    name,
    new RegExp(`^(?:${value})${isList ? `(?:,(?:${value}))*` : ""}$`)
  ])
) as Record<PartName, RegExp>
/** The parts that name a time, which is what `startTime` is for. */
const timeParts = ["DTSTART", "BYHOUR", "BYMINUTE", "BYSECOND"]
/** What a rule by the week can have and still move to other days. The rest is tied to the days it names. */
const movableParts: readonly PartName[] = ["FREQ", "INTERVAL", "BYDAY", "WKST", "COUNT", "UNTIL"]

export type Rule = Readonly<Partial<Record<PartName, string>>>

/** A rule, with the local time of its first date, such as `2027-01-12T18:00`. */
export type Repeat = { recurrence: string; startTime: string; timeZone: string }

/** A day the rule gives, and the moment it starts. */
export type Planned = { date: string; startTime: Date }

const isPart = (name: string): name is PartName => (partNames as readonly string[]).includes(name)

/** The last day a rule can give, or `null` when it doesn't say. */
export function untilOf({ UNTIL: until }: Rule): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(until ?? "")
  const date = match ? match.slice(1).join("-") : ""
  return isDate(date) ? date : null
}

/** How many dates a rule gives, or `null` when it doesn't say. */
export const countOf = ({ COUNT: count }: Rule): number | null => (count === undefined ? null : Number(count))

/** Reads a rule, or says what's wrong with it. */
export function readRule(text: string): { rule: Rule } | { problem: string } {
  const rule: Partial<Record<PartName, string>> = {}
  for (const part of text.toUpperCase().split(";")) {
    const [name = "", value = "", ...rest] = part.split("=")
    if (timeParts.includes(name)) {
      return { problem: `Leave out \`${name}\`. \`startTime\` says when it starts.` }
    }
    if (!isPart(name) || value === "" || rest.length > 0) {
      return { problem: `\`${part.slice(0, 40)}\` isn't a part of a rule, such as \`FREQ=WEEKLY\`.` }
    }
    if (rule[name] !== undefined) {
      return { problem: `It has \`${name}\` twice.` }
    }
    rule[name] = value
  }
  if (!patterns.FREQ.test(rule.FREQ ?? "")) {
    return { problem: "It needs a `FREQ` of `DAILY`, `WEEKLY`, `MONTHLY` or `YEARLY`." }
  }
  if (rule.UNTIL !== undefined && untilOf(rule) === null) {
    return { problem: "`UNTIL` is a date without a time, such as `20270601`." }
  }
  const wrong = partNames.find((name) => rule[name] !== undefined && !patterns[name].test(rule[name]))
  if (wrong) {
    return { problem: `\`${wrong}\` can't be \`${rule[wrong]?.slice(0, 40)}\`.` }
  }
  if (rule.COUNT !== undefined && rule.UNTIL !== undefined) {
    return { problem: "It can have a `COUNT` or an `UNTIL`, not both." }
  }
  try {
    toLibrary(rule, "2027-01-01")
  } catch {
    return { problem: "The standard for `RRULE` doesn't allow that rule." }
  }
  return { rule }
}

/** Reads a rule that was checked before. */
export function ruleOf(text: string): Rule {
  const read = readRule(text)
  if ("problem" in read) {
    throw new Error(`The rule ${text} can't be read: ${read.problem}`)
  }
  return read.rule
}

export const writeRule = (rule: Rule): string =>
  partNames.flatMap((name) => (rule[name] === undefined ? [] : [`${name}=${rule[name]}`])).join(";")

/** How far a rule is followed, in days, weeks, months or years: a class every day for more than 80 years. */
const mostSteps = 30_000

/** The days alone, in UTC, so no clock ever changes in them. When it ends is worked out here. */
function toLibrary({ COUNT: _count, UNTIL: _until, ...days }: Rule, first: string) {
  return new RRuleTemporal({
    rruleString: `DTSTART:${first.replaceAll("-", "")}T000000Z\nRRULE:${writeRule(days)}`,
    strict: true,
    cache: false,
    maxIterations: mostSteps
  })
}

const dayOf = (startTime: string) => startTime.slice(0, 10)
const minutesIn = (startTime: string) => minutesOf(startTime.slice(11)) ?? 0

/** The local time of a moment, as a rule has it. */
export function localTimeAt(time: Date, timeZone: string): string {
  const date = dateAt(time.getTime(), timeZone)
  // The clocks can have changed since midnight, so it's the time on the clock and not how long the day has been.
  const passed = Math.round((time.getTime() - startOfDay(date, timeZone)) / minute)
  const near = [passed, passed + 60, passed - 60, passed + 30, passed - 30]
  const minutes = near.find((one) => one >= 0 && momentOf(date, one, timeZone).time === time.getTime()) ?? passed
  return `${date}T${[Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, "0")).join(":")}`
}

/**
 * The dates a rule gives in order, after one day and up to another, and never more than `most`. A day without that local
 * time, such as when the clocks jump over it, isn't one of them, so it doesn't count.
 */
export function plannedDates(
  { recurrence, startTime, timeZone }: Repeat,
  { after = "", to = null, most }: { after?: string; to?: string | null; most: number }
): Planned[] {
  const rule = ruleOf(recurrence)
  const until = untilOf(rule)
  let left = countOf(rule) ?? Infinity
  const last = [to, until].filter((date) => date !== null).sort()[0]
  const found: Planned[] = []
  const addDay = (day: { toString(): string }) => {
    const date = day.toString().slice(0, 10)
    if (last !== undefined && date > last) {
      return false
    }
    const { time, exists } = momentOf(date, minutesIn(startTime), timeZone)
    left -= Number(exists)
    if (exists && date > after) {
      found.push({ date, startTime: new Date(time) })
    }
    return left > 0 && found.length < most
  }
  try {
    toLibrary(rule, dayOf(startTime)).all(addDay)
  } catch (error) {
    // It gives up on days that never come, such as 30 February.
    if (!(error instanceof Error && error.message.startsWith("Maximum iterations"))) {
      throw error
    }
  }
  return found
}

/** Whether a rule goes on until someone ends it. */
export const hasNoEnd = (recurrence: string): boolean => {
  const { COUNT: count, UNTIL: until } = ruleOf(recurrence)
  return count === undefined && until === undefined
}

/** The same days, with an end of its own: a number of them, a last day, or neither. */
export function withEnd(recurrence: string, { count, until }: { count?: number; until?: string } = {}): string {
  const { COUNT: _count, UNTIL: _until, ...days } = ruleOf(recurrence)
  return writeRule({
    ...days,
    ...(count === undefined ? {} : { COUNT: String(count) }),
    ...(until === undefined ? {} : { UNTIL: until.replaceAll("-", "") })
  })
}

/** A rule's days, always written in the same way: without its end, and with what it leaves out. */
function daysOf(recurrence: string, first: string): string {
  const { COUNT: _count, UNTIL: _until, INTERVAL: interval = "1", WKST: weekStart = "MO", ...days } = ruleOf(recurrence)
  const inOrder = Object.entries(days).map(([name, value]) => [name, value.split(",").sort().join(",")])
  // When a week starts only matters when some weeks are skipped or counted.
  const countsWeeks = Number(interval) > 1 || days.BYWEEKNO !== undefined
  return writeRule({
    ...(days.FREQ === "WEEKLY" ? { BYDAY: weekdayOf(first) } : {}),
    ...Object.fromEntries(inOrder),
    INTERVAL: String(Number(interval)),
    ...(countsWeeks ? { WKST: weekStart } : {})
  })
}

/** Whether two rules give the same days from a first one on, whatever their ends. */
export const hasSameDays = (one: string, other: string, first: string): boolean =>
  daysOf(one, first) === daysOf(other, first)

const shiftWeekday = (weekday: string, days: number) =>
  weekdays[(((weekdays.indexOf(weekday as Weekday) + days) % 7) + 7) % 7] ?? weekday

/** A rule whose days all move by as many days, or `null` when it names days that can't, such as the 1st of the month. */
export function shiftRule(recurrence: string, days: number): string | null {
  const rule = ruleOf(recurrence)
  if (days === 0) {
    return recurrence
  }
  const isByWeek = rule.FREQ === "WEEKLY" || rule.FREQ === "DAILY"
  if (!isByWeek || !Object.keys(rule).every((name) => movableParts.includes(name as PartName))) {
    return null
  }
  const until = untilOf(rule)
  return writeRule({
    ...rule,
    ...(rule.BYDAY === undefined
      ? {}
      : {
          BYDAY: rule.BYDAY.split(",")
            .map((day) => shiftWeekday(day, days))
            .join(",")
        }),
    // Every second week has to begin on the day that follows, or some of its days would land in the week between.
    ...(rule.FREQ === "WEEKLY" ? { WKST: shiftWeekday(rule.WKST ?? "MO", days) } : {}),
    ...(until === null ? {} : { UNTIL: addDays(until, days).replaceAll("-", "") })
  })
}
