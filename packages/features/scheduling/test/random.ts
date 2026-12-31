// Random teams, hours and time zones, which are the same every time for a seed.
import { isDeepStrictEqual } from "node:util"
import { isSqlite } from "@better-apps/testing/database"
import type { DateOverride, WeeklyHours } from "../src/index.js"
import type { ModelSchedule } from "./model.js"

const day = 24 * 60

/**
 * Which random runs a test does: as many as usual from the first, or what `FIRST` and `SEEDS` say. A database that isn't
 * in memory takes about twenty times as long, so it gets a tenth of them.
 */
export function seedsFor(usual: number) {
  const { FIRST: first = 1, SEEDS = isSqlite ? usual : Math.ceil(usual / 10) } = process.env
  const seeds = Number(SEEDS)
  return {
    first: Number(first),
    seeds,
    /** What didn't happen often enough for the test to say anything. Fewer runs than usual don't have to have it all. */
    tooRare: (counts: Readonly<Record<string, number>>, names: readonly string[], share: number) =>
      names.filter((name) => (counts[name] ?? 0) < (seeds < usual ? 0 : Math.floor(seeds * share)))
  }
}

/** Chance that's the same every time for a seed, so a failure can be repeated. */
export function chance(seed: number) {
  let state = (seed * 1_000_003) % 2_147_483_647
  const random = () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
  const below = (most: number) => Math.floor(random() * most)
  return {
    below,
    isLikely: (share: number) => random() < share,
    pick: <Item>(list: readonly Item[]): Item => list[below(list.length)]!,
    some: <Item>(list: readonly Item[], most: number): Item[] =>
      list
        .map((item) => [random(), item] as const)
        .sort(([a], [b]) => a - b)
        .slice(0, 1 + below(most))
        .map(([, item]) => item)
  }
}

export type Chance = ReturnType<typeof chance>

// Around the nights that clocks change in each of these. Some change at midnight, and one by half an hour.
export const places = [
  { near: "2027-03-12T15:20", timeZones: ["America/New_York", "America/Havana", "Europe/London"] },
  { near: "2027-03-26T09:05", timeZones: ["Europe/London", "Asia/Beirut", "Asia/Kathmandu"] },
  { near: "2027-04-01T22:40", timeZones: ["Australia/Lord_Howe", "Pacific/Chatham", "Asia/Tokyo"] },
  { near: "2027-04-28T11:00", timeZones: ["Africa/Cairo", "Asia/Kolkata", "Pacific/Kiritimati"] },
  { near: "2027-09-02T18:30", timeZones: ["America/Santiago", "Pacific/Pago_Pago", "Africa/Casablanca"] },
  { near: "2027-10-28T06:15", timeZones: ["Africa/Cairo", "Europe/London", "America/New_York"] },
  { near: "2027-11-05T13:45", timeZones: ["America/New_York", "America/Havana", "America/St_Johns"] },
  { near: "2028-02-27T20:00", timeZones: ["UTC", "Pacific/Auckland", "America/Los_Angeles"] }
] as const

const textOf = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`

function someRanges({ pick }: Chance): [string, string][] {
  const [first, second] = [pick([0, 60, 90, 420, 540, 555, 600]), pick([0, 840, 870, 1260])]
  const morning: [string, string] = [textOf(first), textOf(first + pick([45, 90, 180, 240]))]
  const later: [string, string] = [textOf(second), textOf(Math.min(day, second + pick([60, 100, 240, 720])))]
  return pick([
    [morning],
    [morning, ...(second > 0 ? [later] : [])],
    second > 0 ? [later] : [morning],
    [["00:00", "24:00"]],
    [
      ["00:00", "02:30"],
      ["22:00", "24:00"]
    ]
  ])
}

const weekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const

export function someHours(random: Chance): WeeklyHours {
  const usual = someRanges(random)
  return Object.fromEntries(
    weekdays.flatMap((weekday) =>
      random.isLikely(0.85) ? [[weekday, random.isLikely(0.7) ? usual : someRanges(random)]] : []
    )
  )
}

const dateText = (time: number) => new Date(time * 60_000).toISOString().slice(0, 10)

export function someSchedule(random: Chance, timeZones: readonly string[], now: number): ModelSchedule {
  const date = (days: number) => dateText(now + days * day)
  const overrides = Array.from({ length: random.below(4) }, (_, index): DateOverride => {
    const from = random.below(9)
    // Two can't both have hours for a day, and a day off wins from one that does.
    const hours = index > 0 || random.isLikely(0.4) ? [] : someRanges(random)
    return random.isLikely(0.6)
      ? { date: date(from), hours }
      : { from: date(from), to: date(from + random.below(3)), hours }
  })
  return {
    timeZone: random.pick(timeZones),
    hours: random.isLikely(0.15)
      ? (Object.fromEntries(weekdays.map((weekday) => [weekday, [["00:00", "24:00"]]])) as WeeklyHours)
      : someHours(random),
    overrides,
    maxPerDay: random.isLikely(0.35) ? 1 + random.below(2) : null
  }
}

/** Fails with what one has and the other doesn't, since two long lists are hard to tell apart. */
export function compare(what: string, real: readonly unknown[], model: readonly unknown[]): void {
  if (isDeepStrictEqual(real, model)) {
    return
  }
  const without = (list: readonly unknown[], other: readonly unknown[]) => {
    const texts = new Set(other.map((item) => JSON.stringify(item)))
    return JSON.stringify(list.filter((item) => !texts.has(JSON.stringify(item))).slice(0, 5))
  }
  throw new Error(`${what}. Only the real one has ${without(real, model)}, only the model ${without(model, real)}.`)
}
