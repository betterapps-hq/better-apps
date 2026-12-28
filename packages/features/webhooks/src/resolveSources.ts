// The sources an app gives, checked once when it starts.
import type { SourceDefinition, SourceDefinitions, SourceOptions } from "./defineSource.js"
import { webhooksEvents } from "./events.js"

/** 1 MB, which is more than nearly every sender sends. */
const usualBodySize = 1024 * 1024

/** The most that one connection sends in an hour, unless the app says otherwise. */
const usualPerHour = 10_000

/** One of the app's sources, with what it left out. */
export type Source = Pick<SourceOptions, "handle" | "getOrgId"> &
  Pick<SourceDefinition, "type" | "read" | "isSecret" | "secretFrom" | "hasConnections"> & {
    name: string
    /** What the app's own service signs with. A connection has its own. */
    secrets: readonly string[]
    /** What it takes, or `null` for everything. */
    events: readonly string[] | null
    forward: boolean
    maxBodySize: number
    /** The most that one connection can send in an hour. */
    maxPerHour: number
  }

/** The first word of each of webhooks' own events. Something that a sender sent must never look like one of those. */
const ownWords = new Set(["webhook", ...Object.keys(webhooksEvents()).map((type) => type.split(".")[0])])

/** What destinations know something from a source as. All event names have dots, so a `/` becomes one. */
export const toForwardedType = (source: string, type: string): string => `${source}.${type.replaceAll("/", ".")}`

function resolveSource(name: string, { options, ...definition }: SourceDefinition): Source {
  const { hasConnections } = definition
  const { secret, events, handle, getOrgId, forward = false } = options
  const { maxBodySize = usualBodySize, maxPerHour = usualPerHour } = options
  const refuse = (why: string): never => {
    throw new Error(`The webhooks source "${name}" ${why}`)
  }
  if (!/^[a-z][a-z0-9]*$/i.test(name)) {
    refuse("needs a name of letters and digits that starts with a letter, since it's part of its address.")
  }
  if (!handle && !forward) {
    refuse("needs `handle` or `forward`. Otherwise nothing happens with what it gets.")
  }
  if (events?.length === 0) {
    refuse("has an empty list of `events`, so it takes nothing. Without a list it takes everything.")
  }
  if (forward && !events) {
    refuse("needs `events`, the ones that destinations can choose, since it has `forward`.")
  }
  if (hasConnections && (secret !== undefined || getOrgId)) {
    refuse("has `connections`, and each of those has a secret and an organization of its own. Leave out the source's.")
  }
  if (forward && !hasConnections && !getOrgId) {
    refuse("needs `getOrgId`, which says whose destinations get its events, since it has `forward`.")
  }
  if (forward && ownWords.has(name)) {
    refuse("needs another name to have `forward`. Its events would look like webhooks' own.")
  }
  if (!Number.isInteger(maxBodySize) || maxBodySize < 1) {
    refuse("has a `maxBodySize` that isn't a whole number of bytes of 1 or more.")
  }
  if (!Number.isInteger(maxPerHour) || maxPerHour < 1) {
    refuse("has a `maxPerHour` that isn't a whole number of 1 or more.")
  }
  return {
    ...definition,
    name,
    secrets: secret === undefined ? [] : [secret].flat(),
    events: events ?? null,
    handle,
    getOrgId,
    forward,
    maxBodySize,
    maxPerHour
  }
}

export const resolveSources = (definitions: SourceDefinitions = {}): ReadonlyMap<string, Source> =>
  new Map(Object.entries(definitions).map(([name, definition]) => [name, resolveSource(name, definition)]))
