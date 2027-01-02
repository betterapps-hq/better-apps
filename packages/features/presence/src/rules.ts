// The rooms' own settings, checked when the app or the room starts, so a mistake shows up before anyone joins.
import type { StandardSchemaV1 } from "better-apps"
import { limits, type Rate } from "./limits.js"
import type { RoomFacts, RoomRules, RoomSubjects } from "./options.js"
import type { AwayAfter, Sends } from "./protocol.js"

/** A record type's room settings, checked and filled in. */
export interface ResolvedRules {
  directCursors: readonly string[] | null
  /** What the room sends. It throws when the app's function does, or returns something that isn't a setting. */
  sends(facts: RoomFacts): Sends
  /** What the room sends before it's asked. */
  defaults: Sends
  metadata: StandardSchemaV1 | null
  awayAfter: AwayAfter
  maxConnections: number
  maxRate: Rate
}

/** Sends only that someone is here. A room uses it when the app's `sends` fails. */
export const sendsNothing: Sends = {
  names: false,
  images: false,
  status: false,
  metadata: false,
  userIds: false,
  typing: false,
  cursors: false,
  textSelections: false
}

const day = 24 * 60 * 60

/** Reads a setting that's a whole number in a range, or throws. */
export function wholeNumber(name: string, value: unknown, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}.`)
  }
  return value as number
}

function readSends(where: string, settings: unknown, defaults: Sends, hasMetadata: boolean): Sends {
  if (typeof settings !== "object" || settings === null || settings instanceof Promise) {
    throw new Error(`${where} \`sends\` must be an object, or a function that returns one at once.`)
  }
  const sends: Record<string, boolean | readonly string[]> = { ...defaults }
  for (const [key, value] of Object.entries(settings)) {
    if (!Object.hasOwn(defaults, key)) {
      throw new Error(`${where} \`sends\` has no \`${key}\` setting.`)
    }
    if (value === undefined) {
      continue
    }
    const isKeys = key === "metadata" && Array.isArray(value) && value.every((item) => typeof item === "string")
    if (typeof value !== "boolean" && !isKeys) {
      throw new Error(
        `${where} \`sends.${key}\` must be true or false${key === "metadata" ? ", or a list of keys" : ""}.`
      )
    }
    if (key === "metadata" && value !== false && !hasMetadata) {
      throw new Error(`${where} needs a \`metadata\` schema to send \`metadata\`.`)
    }
    sends[key] = isKeys ? [...new Set(value as string[])].sort() : (value as boolean)
  }
  return sends as unknown as Sends
}

function readAway(name: string, value: number | false | undefined, fallback: number, min: number): number | false {
  return value === false ? false : wholeNumber(name, value ?? fallback, min, day)
}

/** Checks a record type's room settings and fills in the defaults. */
export function resolveRules(subjectType: string, rules: RoomRules): ResolvedRules {
  const where = `The "${subjectType}" subject type's`
  const metadata = rules.metadata ?? null
  const defaults: Sends = { ...sendsNothing, names: true, images: true, status: true, metadata: metadata !== null }
  const read = (settings: unknown) => readSends(where, settings, defaults, metadata !== null)
  const setting = rules.sends ?? {}
  const stunUrls = rules.directCursors ? (rules.directCursors.stunUrls ?? []) : null
  if (
    stunUrls &&
    (!Array.isArray(stunUrls) ||
      stunUrls.length > 4 ||
      stunUrls.some(
        (url: unknown) => typeof url !== "string" || url.length > 255 || !/^stuns?:[a-z0-9.-]+(?::\d{1,5})?$/i.test(url)
      ))
  ) {
    throw new Error(`${where} \`directCursors.stunUrls\` must list up to four STUN addresses.`)
  }
  const fixed = typeof setting === "function" ? null : read(setting)
  return {
    sends: (facts) => fixed ?? read((setting as (facts: RoomFacts) => unknown)(facts)),
    defaults: fixed ?? defaults,
    directCursors: stunUrls,
    metadata,
    awayAfter: {
      idle: readAway(`${where} \`awayAfter.idle\``, rules.awayAfter?.idle, 300, 30),
      hidden: readAway(`${where} \`awayAfter.hidden\``, rules.awayAfter?.hidden, 0, 0)
    },
    maxConnections: wholeNumber(
      `${where} \`maxConnections\``,
      rules.maxConnections ?? limits.defaultConnections,
      2,
      limits.maxConnections
    ),
    maxRate: {
      page: wholeNumber(
        `${where} \`maxRate.page\``,
        rules.maxRate?.page ?? limits.defaultRate.page,
        1,
        limits.maxRate.page
      ),
      room: wholeNumber(
        `${where} \`maxRate.room\``,
        rules.maxRate?.room ?? limits.defaultRate.room,
        10,
        limits.maxRate.room
      )
    }
  }
}

/** Checks every record type's room settings. */
export function resolveSubjects(subjects: RoomSubjects): ReadonlyMap<string, ResolvedRules> {
  return new Map(Object.entries(subjects).map(([type, rules]) => [type, resolveRules(type, rules)]))
}

/** Whether two rooms' settings send the same things. */
export function sendsTheSame(a: Sends, b: Sends): boolean {
  return (Object.keys(sendsNothing) as (keyof Sends)[]).every(
    (key) => JSON.stringify(a[key]) === JSON.stringify(b[key])
  )
}
