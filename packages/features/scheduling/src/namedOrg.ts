// The organization of what a list is about.
import type { OneOrMore } from "./data.js"
import { findIn, unique, type Engine } from "./engine.js"
import { asList } from "./filters.js"
import { eventModel, eventTypeModel, resourceModel, seriesModel } from "./schema.js"

type Ids = OneOrMore<string> | undefined

type Naming = {
  orgId?: string | undefined
  seriesId?: Ids
  eventId?: string | undefined
  eventTypeId?: Ids
  resourceId?: Ids
}

/** What a list is about, when that's named. Each of these is in one organization. */
export function namedIn(input: Naming): { model: string; ids: string[] } | null {
  const named = [
    { model: seriesModel, value: input.seriesId },
    { model: eventModel, value: input.eventId },
    { model: eventTypeModel, value: input.eventTypeId },
    { model: resourceModel, value: input.resourceId }
  ]
  const [first] = named.flatMap(({ model, value }) => (value === undefined ? [] : [{ model, ids: asList(value) }]))
  return first ? { model: first.model, ids: unique(first.ids) } : null
}

/**
 * Finds the organization of what a list is about, for whoever leaves out the `orgId`. A visitor and the app's own
 * server aren't in any, and someone who's signed in can look at another one's. When it's about things of several, it
 * stays the caller's own.
 */
export async function withOrgOfNamed<Input extends Naming>({ db }: Engine, input: Input): Promise<Input> {
  const named = input.orgId === undefined ? namedIn(input) : null
  const found = named ? await findIn<{ orgId: string }>(db, named.model, "id", named.ids, [], ["orgId"]) : []
  const [orgId, another] = unique(found.map((row) => row.orgId))
  return orgId === undefined || another !== undefined ? input : { ...input, orgId }
}
