// What an event type, a series and an event use, such as a room. Each has a list of its own.
import type { DatabaseAdapter, Where } from "better-apps"
import { create, need, unlink, type Draft } from "./change.js"
import { findIn, groupsOf } from "./engine.js"
import { eventResourceModel, eventTypeResourceModel, resourceModel, seriesResourceModel } from "./schema.js"

const links = {
  eventType: { model: eventTypeResourceModel, field: "eventTypeId" },
  series: { model: seriesResourceModel, field: "seriesId" },
  event: { model: eventResourceModel, field: "eventId" }
} as const

/** What has resources. */
export type User = keyof typeof links

type Link = { id: string; resourceId: string } & Record<string, string>

/** Reads what some of them use, by their ids. The order is always the same, so two lists can be compared. */
export async function readResourceIds(
  db: DatabaseAdapter,
  user: User,
  ids: readonly string[]
): Promise<(id: string) => string[]> {
  const { model, field } = links[user]
  const rows = groupsOf(await findIn<Link>(db, model, field, ids, [], [field, "resourceId"]), (row) => row[field])
  return (id) => (rows.get(id) ?? []).map(({ resourceId }) => resourceId).sort()
}

/**
 * Finds those that use one of some resources. A busy room has more events every year, so the other conditions find those
 * first, by their time.
 */
export const usesOneOf = (user: User, resourceIds: readonly string[]): Where => ({
  from: links[user].model,
  field: links[user].field,
  isMany: user === "event",
  matches: [{ field: "resourceId", operator: "in", value: resourceIds }]
})

/** Changes what one of them uses from one list to another. */
export function changeLinks(
  draft: Draft,
  user: User,
  id: string,
  { before, after }: { before: readonly string[]; after: readonly string[] }
): void {
  const { model, field } = links[user]
  const made = draft.created.get(model) as Set<Link> | undefined
  const gone = before.filter((resourceId) => !after.includes(resourceId))
  const isGone = (row: Link) => row[field] === id && gone.includes(row.resourceId)
  const unmade = gone.length > 0 && made ? [...made].filter(isGone) : []
  unmade.forEach((row) => made?.delete(row))
  if (gone.length > unmade.length) {
    unlink(draft, { model, field, id, resourceIds: gone })
  }
  for (const resourceId of after.filter((one) => !before.includes(one))) {
    need(draft, resourceModel, resourceId)
    create<Link>(draft, model, { id: crypto.randomUUID(), [field]: id, resourceId } as Link)
  }
}
