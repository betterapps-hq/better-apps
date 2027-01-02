import type { DatabaseAdapter } from "@better-apps/core"
import { appId } from "./app-events"
import type { BetterAppsEvent, EventHandler, OrgEvent, OrgEventDefinition, OrgEventType } from "./events"
import type { BetterAppsFeature } from "./feature"
import type { Subjects } from "./subjects"

/** A feature, and how it handles an event. */
export interface Subscriber {
  /** Stable across deployments. A feature can hear the same event through both subscriptions. */
  id: string
  feature: BetterAppsFeature
  handle: EventHandler
}

/** What names a type of event: its feature and its own name. */
type EventName = Pick<BetterAppsEvent, "feature" | "type">

const ownerOf = (feature: string) => (feature === appId ? "the app" : `the "${feature}" feature`)

// Feature ids have no spaces, so no two events share a key.
const keyOf = ({ feature, type }: EventName) => `${feature} ${type}`

/** The events that say which organization they're about, by name, in the order of their features. */
function findOrgEvents(features: readonly BetterAppsFeature[]) {
  const found = new Map<string, EventName & { definition: OrgEventDefinition }>()
  for (const { id: feature, events } of features) {
    for (const [type, definition] of Object.entries(events ?? {})) {
      const { getOrgId } = definition
      if (getOrgId) {
        found.set(keyOf({ feature, type }), { feature, type, definition: { ...definition, getOrgId } })
      }
    }
  }
  return found
}

/** Stops the app from starting with two events of one name, since whoever hears every event couldn't tell them apart. */
function checkNames(events: Iterable<EventName>): void {
  const owners = new Map<string, string>()
  for (const { feature, type } of events) {
    const owner = owners.get(type)
    if (owner !== undefined) {
      throw new Error(
        `Both ${ownerOf(owner)} and ${ownerOf(feature)} declare a "${type}" event with \`getOrgId\`, and features that hear every event couldn't tell them apart. Rename one of them.`
      )
    }
    owners.set(type, feature)
  }
}

/** An event's data without the fields its declaration keeps from `onAny`. */
function withoutOmitted(data: unknown, { omit = [] }: OrgEventDefinition): unknown {
  if (omit.length === 0 || typeof data !== "object" || data === null) {
    return data
  }
  return Object.fromEntries(Object.entries(data).filter(([field]) => !omit.includes(field)))
}

function toOrgEvent(event: BetterAppsEvent, definition: OrgEventDefinition): OrgEvent {
  // Some features keep "no organization" as empty text.
  const orgId = definition.getOrgId(event.data as never) || null
  const subjects = definition.getSubjects?.(event.data as never) ?? []
  return { ...event, data: withoutOmitted(event.data, definition), orgId, subjects }
}

/** Who hears which event: the features' and the app's handlers in `on`, and the features that hear every event. */
export function createSubscribers(features: readonly BetterAppsFeature[]) {
  const named = new Map<string, Subscriber[]>()
  for (const feature of features) {
    for (const [emitter, handlers] of Object.entries(feature.on ?? {})) {
      // A handler can be left out with `undefined`, such as when a setting turns it off.
      for (const [type, handle] of Object.entries(handlers ?? {})) {
        if (handle) {
          const key = keyOf({ feature: emitter, type })
          named.set(key, [...(named.get(key) ?? []), { id: `${feature.id}:on`, feature, handle }])
        }
      }
    }
  }
  const forAny = features.flatMap((feature) => (feature.onAny ? [{ feature, onAny: feature.onAny }] : []))
  const orgEvents = findOrgEvents(features)
  if (forAny.length > 0) {
    checkNames(orgEvents.values())
  }

  const eventTypes = [...orgEvents.values()].map(({ feature, type, definition }): OrgEventType => {
    const { example } = definition
    return { feature, type, ...(example !== undefined && { example: withoutOmitted(example, definition) }) }
  })

  const namedFor = (event: EventName) => named.get(keyOf(event)) ?? []
  const orgDefinitionOf = (event: EventName) => orgEvents.get(keyOf(event))?.definition

  /** Everyone who handles an event: those who named it first, then those who hear every event. */
  function handlersOf(event: BetterAppsEvent): readonly Subscriber[] {
    const definition = orgDefinitionOf(event)
    if (!definition || forAny.length === 0) {
      return namedFor(event)
    }
    const describe = async (subjects: Subjects) => {
      const { isRestricted } = definition
      return {
        ...toOrgEvent(event, definition),
        // Only a clear no lets others see it.
        isRestricted: isRestricted ? (await isRestricted(event.data as never, { subjects })) !== false : false
      }
    }
    let described: ReturnType<typeof describe> | undefined
    return [
      ...namedFor(event),
      ...forAny.map(({ feature, onAny }): Subscriber => ({
        id: `${feature.id}:onAny`,
        feature,
        handle: async (_event, context) => onAny.handle(await (described ??= describe(context.subjects)), context)
      }))
    ]
  }

  /**
   * The ids of the events that nobody would handle: no handler names them, and no feature that hears every event wants
   * them. A failure to find that out goes to `reportError` with the id of the feature it's from, and the events it's
   * about count as wanted, so none is lost.
   */
  async function findUnwanted(
    events: readonly BetterAppsEvent[],
    { db, reportError }: { db: DatabaseAdapter; reportError: (error: unknown, feature: string) => void }
  ): Promise<ReadonlySet<string>> {
    const asked: OrgEvent[] = []
    for (const event of forAny.length > 0 ? events : []) {
      const definition = orgDefinitionOf(event)
      if (!definition || namedFor(event).length > 0) {
        continue
      }
      try {
        asked.push(toOrgEvent(event, definition))
      } catch (error) {
        reportError(error, event.feature)
      }
    }
    if (asked.length === 0) {
      return new Set()
    }
    const answers = await Promise.all(
      forAny.map(async ({ feature, onAny }) => {
        try {
          return await onAny.wants(asked, { db })
        } catch (error) {
          reportError(error, feature.id)
          return []
        }
      })
    )
    return new Set(asked.filter((_, index) => answers.every((wanted) => wanted[index] === false)).map(({ id }) => id))
  }

  return {
    eventTypes,
    /** Whether anyone listens to any event. */
    isListening: named.size > 0 || forAny.length > 0,
    /** Whether anyone could handle an event of this type. */
    isHeard: (event: EventName) =>
      namedFor(event).length > 0 || (forAny.length > 0 && orgDefinitionOf(event) !== undefined),
    handlersOf,
    findUnwanted
  }
}
