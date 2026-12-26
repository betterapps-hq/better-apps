// When the dates of a series are once all of it moves, or once it ends at another time.
import { refuseInput } from "./errors.js"
import { addDays, asPicked, dateAt } from "./localTime.js"
import {
  countOf,
  hasNoEnd,
  hasSameDays,
  plannedDates,
  readRule,
  ruleOf,
  shiftRule,
  untilOf,
  withEnd,
  writeRule,
  type Planned
} from "./recurrence.js"
import type { SeriesRow } from "./schema.js"

/** What a series has its dates by. */
export type Plan = Pick<SeriesRow, "recurrence" | "startTime" | "timeZone" | "excludedDates" | "plannedUntil">

const firstDay = ({ startTime }: Plan) => startTime.slice(0, 10)

/** The first day that a rule gives from some moment on. */
export function plannedFrom(plan: Plan, from: Date): Planned | undefined {
  const after = addDays(dateAt(from.getTime(), plan.timeZone), -1)
  // The one on that day can have started already.
  return plannedDates(plan, { after, most: 2 }).find(
    ({ startTime }) => asPicked(startTime, from, plan.timeZone) >= from
  )
}

type Move = {
  /** From when on its dates move. */
  from: Date
  days: number
  /** The local time they start at, such as `18:00`. */
  time: string
  timeZone: string
}

/**
 * The days that a series leaves out once its dates move. What's on the calendar moves as it is, so a gap in it moves
 * too. Later dates aren't there yet, so for those a holiday stays the day it was.
 */
function moveExcluded({ excludedDates, recurrence, plannedUntil }: Plan, days: number): string[] | null {
  if (excludedDates === null || days === 0) {
    return excludedDates
  }
  const last = untilOf(ruleOf(recurrence)) ?? plannedUntil
  const gaps = excludedDates.filter((date) => date <= last).map((date) => addDays(date, days))
  return [...gaps, ...excludedDates.filter((date) => date > addDays(last, days))].sort()
}

/**
 * Moves the days of a rule from some moment on. The ones before it keep theirs, so the rule starts over with the first
 * day that moves.
 */
export function movePlan(plan: Plan, { from, days, time, timeZone }: Move): Plan {
  const first = plannedFrom(plan, from)
  if (!first) {
    return { ...plan, timeZone }
  }
  const shifted = shiftRule(withEnd(plan.recurrence), days)
  if (shifted === null) {
    return refuseInput("This goes by the month or the year, so it keeps its days. Only the time of day can change.", [
      "startTime"
    ])
  }
  const rule = ruleOf(plan.recurrence)
  const until = untilOf(rule)
  const moved = {
    recurrence: shifted,
    startTime: `${addDays(first.date, days)}T${time}`,
    timeZone,
    excludedDates: moveExcluded(plan, days),
    plannedUntil: addDays(plan.plannedUntil, days)
  }
  if (until !== null) {
    return { ...moved, recurrence: withEnd(shifted, { until: addDays(until, days) }) }
  }
  if (countOf(rule) === null) {
    return moved
  }
  // How many of them are left, counted at the new time, since a day can be without it. The days that are left out count.
  const left = plannedDates(
    { ...moved, recurrence: withEnd(shifted, { until: moved.plannedUntil }), excludedDates: null },
    { most: Infinity }
  )
  return { ...moved, recurrence: withEnd(shifted, { count: Math.max(1, left.length) }) }
}

/** A rule with another end: what the series goes by then, its last day, and the days to put on the calendar. */
type Ending = { plan: Plan; last: string | null; added: Planned[] }

/**
 * Gives a rule another end, or none. `known` are the rules that whoever typed it can have gone by: the one from before a
 * move, and the one from after it.
 */
export function endPlan(
  plan: Plan,
  typed: string,
  { known, now, horizon, most }: { known: readonly Plan[]; now: Date; horizon: string; most: number }
): Ending {
  const read = readRule(typed)
  if ("problem" in read) {
    return refuseInput(read.problem, ["recurrence"])
  }
  const rule = writeRule(read.rule)
  if (!known.some((one) => hasSameDays(rule, one.recurrence, firstDay(one)))) {
    refuseInput(
      "A series keeps its days, and a `recurrence` only changes when it ends. For other days, cancel this one from a date on and make a new one.",
      ["recurrence"]
    )
  }
  const [count, until] = [countOf(read.rule), untilOf(read.rule)]
  const recurrence = withEnd(plan.recurrence, {
    ...(count === null ? {} : { count }),
    ...(until === null ? {} : { until })
  })
  const isEndless = hasNoEnd(recurrence)
  const yesterday = addDays(dateAt(now.getTime(), plan.timeZone), -1)
  const ahead = plannedDates(
    { ...plan, recurrence },
    isEndless ? { after: plan.plannedUntil, to: horizon, most: Infinity } : { after: yesterday, most: most + 1 }
  )
  if (!isEndless && ahead.length > most) {
    refuseInput(`A series that ends can have up to ${most} dates.`, ["recurrence"])
  }
  const added = ahead.filter(({ date, startTime }) => date > plan.plannedUntil && startTime > now)
  const last = isEndless ? null : (ahead.at(-1)?.date ?? yesterday)
  return { plan: { ...plan, recurrence, plannedUntil: last ?? ahead.at(-1)?.date ?? plan.plannedUntil }, last, added }
}

/** Ends a rule before the first day it gives from some moment on. Returns `null` when it gives none any more. */
export function stopPlan(plan: Plan, from: Date): Plan | null {
  const next = plannedFrom(plan, from)
  if (!next) {
    return null
  }
  const until = addDays(next.date, -1)
  const plannedUntil = plan.plannedUntil < until ? plan.plannedUntil : until
  return { ...plan, recurrence: withEnd(plan.recurrence, { until }), plannedUntil }
}
