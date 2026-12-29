import type { OrgEventType } from "better-apps"
import { requireManager } from "./access.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { refuseInput, WebhooksError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { toJson } from "./json.js"
import type { EventTypeExample, OfferedEventType } from "./records.js"

const offeredTypes = (config: Config, { eventTypes }: Context) => eventTypes.filter(config.isOffered)

export async function listEventTypes(config: Config, context: Context): Promise<{ eventTypes: OfferedEventType[] }> {
  await requireManager(config, context)
  return {
    eventTypes: offeredTypes(config, context).map(({ feature, type, example }) => ({
      feature,
      type,
      hasExample: example !== undefined
    }))
  }
}

/** An event's example as a receiver would get it: as JSON, and in the app's own shape. */
async function toSentExample(
  config: Config,
  { actor, author, now }: Context,
  { feature, type, example }: OrgEventType,
  { id, orgId }: { id: string; orgId: string | null }
): Promise<unknown> {
  const data = toJson(example)
  if (!config.transform) {
    return data
  }
  const event = { id, feature, type, data, actor, author, silent: false, createdAt: now, orgId, subjects: [] }
  return toJson(await config.transform({ event }))
}

/** The `data` of a made-up event that a destination could get, for a test. */
export async function makeExample(
  config: Config,
  context: Context,
  { type, ...about }: { type: string; id: string; orgId: string | null }
): Promise<unknown> {
  const found = offeredTypes(config, context).find((offered) => offered.type === type)
  return found?.example === undefined
    ? refuseInput(`There's no example of "${type}". \`listEventTypes\` says which events have one.`, ["type"])
    : toSentExample(config, context, found, about)
}

export async function getEventType(
  config: Config,
  context: Context,
  { type }: Parsed<"eventType">
): Promise<{ eventType: EventTypeExample }> {
  await requireManager(config, context)
  const found = offeredTypes(config, context).find((offered) => offered.type === type)
  if (!found) {
    throw new WebhooksError("NOT_FOUND", "There's no such event.")
  }
  const { feature, example } = found
  const about = { id: crypto.randomUUID(), orgId: context.actor?.orgId ?? null }
  return {
    eventType: {
      feature,
      type,
      example: example === undefined ? null : await toSentExample(config, context, found, about)
    }
  }
}

/** Refuses events that nobody can choose. A destination keeps those `had`, also when they're no longer offered. */
export function checkEvents(
  config: Config,
  context: Context,
  names: readonly string[],
  had: readonly string[] = []
): void {
  const known = new Set(["*", ...had, ...offeredTypes(config, context).map(({ type }) => type)])
  const unknown = names.find((name) => !known.has(name))
  if (unknown !== undefined) {
    refuseInput(`There's no event named "${unknown}". \`listEventTypes\` has their names.`, ["events"])
  }
}
