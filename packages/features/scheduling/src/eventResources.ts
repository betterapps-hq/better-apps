// Giving an event or a series what it uses, such as a room. Nothing else changes that.
import { logResource, takeResources, type Draft, type UsesResources } from "./change.js"
import type { LoadedSeries } from "./load.js"
import { requireResources } from "./resourceDays.js"
import { changeLinks } from "./resourceLinks.js"

/** The ones in a list that aren't in another. */
const notIn = (ids: readonly string[], others: readonly string[]) => ids.filter((id) => !others.includes(id))

/** Gives an event other resources. The ones that are new to it have to be free. */
export function setResources(draft: Draft, loaded: UsesResources, resourceIds: readonly string[]): void {
  const before = loaded.resourceIds
  loaded.resourceIds = [...resourceIds]
  changeLinks(draft, "event", loaded.event.id, { before, after: resourceIds })
  takeResources(draft, loaded, notIn(resourceIds, before))
}

/**
 * Gives a series other resources, for the dates that are added to it. Those have to be free only once there is such a
 * date. It takes their numbers, so nobody can delete one meanwhile.
 */
export async function setSeriesResources(
  draft: Draft,
  loaded: LoadedSeries,
  resourceIds: readonly string[]
): Promise<void> {
  const { series, resourceIds: before } = loaded
  await requireResources(draft.engine, resourceIds, series.orgId, { known: draft.resources })
  loaded.resourceIds = [...resourceIds]
  changeLinks(draft, "series", series.id, { before, after: resourceIds })
  for (const id of notIn(resourceIds, before)) {
    logResource(draft, draft.resources.rows.get(id)!, { seriesId: series.id })
  }
}
