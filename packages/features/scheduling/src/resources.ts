// Rooms, courts, cameras and the like. The app's server makes them, next to a record of its own.
import type { Where } from "better-apps"
import { change, create, need, type Draft } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, findById, orgOf, type Context, type Engine } from "./engine.js"
import { notFound, SchedulingError } from "./errors.js"
import { requireLocation } from "./eventTypes.js"
import { ofEvent } from "./filters.js"
import type { Parsed } from "./inputs.js"
import { makeChange } from "./makeChange.js"
import type { Resource } from "./records.js"
import { hasNoEnd } from "./recurrence.js"
import { usesOneOf } from "./resourceLinks.js"
import {
  eventResourceModel,
  eventTypeResourceModel,
  resourceModel,
  scheduleModel,
  seriesModel,
  type ResourceRow,
  type SeriesRow
} from "./schema.js"
import { toResource } from "./views.js"

/** Refuses hours that aren't a location's in the same organization, also when they're deleted just then. */
async function requireHours(draft: Draft, row: Pick<ResourceRow, "orgId" | "scheduleId">): Promise<void> {
  await requireLocation(draft.engine, row)
  if (row.scheduleId !== null) {
    need(draft, scheduleModel, row.scheduleId)
  }
}

export async function createResource(
  config: Config,
  context: Context,
  { scheduleId = null, orgId }: Parsed<"createResource">
): Promise<{ resource: Resource }> {
  const engine = engineOf(config, context)
  const row = { id: crypto.randomUUID(), orgId: orgId ?? orgOf(engine.actor), scheduleId, lastNumber: 0 }
  await makeChange(engine, async (draft) => {
    await requireHours(draft, row)
    create<ResourceRow>(draft, resourceModel, row)
  })
  return { resource: toResource(row) }
}

/** Gives a resource other hours. What's booked stays. */
export async function updateResource(
  config: Config,
  context: Context,
  { resourceId, scheduleId }: Parsed<"updateResource">
): Promise<{ resource: Resource }> {
  const engine = engineOf(config, context)
  return makeChange(engine, async (draft) => {
    const row = (await findById<ResourceRow>(engine.db, resourceModel, resourceId)) ?? notFound("resource")
    if (row.scheduleId !== scheduleId) {
      await requireHours(draft, { ...row, scheduleId })
      change(draft, resourceModel, row, { scheduleId })
    }
    return { resource: toResource(row) }
  })
}

/**
 * Refuses to delete what something still uses: an event type that isn't archived, an event that isn't over, or a series
 * that goes on, whose next dates get it. One with an end has all of its dates, so only those count.
 */
async function requireUnused({ db, now }: Engine, resourceId: string): Promise<void> {
  const isIn = async (model: string, where: Where) =>
    db.findOne({ model, where: [{ field: "resourceId", value: resourceId }, where], select: ["id"] })
  const isOn: Where = { field: "status", value: "scheduled" }
  const findGoingOn = async () => {
    const waiting = await db.findMany<Pick<SeriesRow, "recurrence">>({
      model: seriesModel,
      where: [isOn, { field: "nextDueAt", operator: "ne", value: null }, usesOneOf("series", [resourceId])],
      select: ["recurrence"]
    })
    return waiting.find(({ recurrence }) => hasNoEnd(recurrence))
  }
  const [eventType, series, event] = await Promise.all([
    isIn(eventTypeResourceModel, { field: "eventTypeId", matches: [{ field: "archivedAt", value: null }] }),
    findGoingOn(),
    isIn(eventResourceModel, ofEvent(isOn, { field: "endTime", operator: "gt", value: now }))
  ])
  const user = (eventType && "An event type") ?? (series && "A series") ?? (event && "An event")
  if (user) {
    throw new SchedulingError("CONFLICT", `${user} uses this resource. Give it another one first.`)
  }
}

/** The number of a resource that's about to go. Nothing else ever has it, and nobody sees it. */
const lastOfAll = -1

/** Deletes a resource that nothing uses any more. What's over or archived loses its link to it. */
export async function deleteResource(config: Config, context: Context, asked: Parsed<"deleteResource">): Promise<void> {
  const engine = engineOf(config, context)
  const { resourceId } = asked
  const row = (await findById<ResourceRow>(engine.db, resourceModel, resourceId)) ?? notFound("resource")
  await requireUnused(engine, resourceId)
  const isGoing: Where = { field: "lastNumber", value: lastOfAll }
  const [going] = await engine.db
    .batch([
      // Whatever started to use it meanwhile has taken its number. Then this finds nothing, and neither does the rest.
      {
        type: "update",
        model: resourceModel,
        where: [
          { field: "id", value: resourceId },
          { field: "lastNumber", value: row.lastNumber }
        ],
        update: { lastNumber: lastOfAll }
      },
      {
        type: "deleteMany",
        model: eventTypeResourceModel,
        where: [
          { field: "resourceId", value: resourceId },
          { field: "resourceId", matches: [isGoing] },
          { field: "eventTypeId", matches: [{ field: "archivedAt", operator: "ne", value: null }] }
        ]
      },
      { type: "deleteMany", model: resourceModel, where: [{ field: "id", value: resourceId }, isGoing] }
    ])
    .catch(async (error: unknown) => {
      // The database keeps one that an event type uses, so nothing is saved when one started to meanwhile.
      await requireUnused(engine, resourceId)
      throw error
    })
  if (!going) {
    await deleteResource(config, context, asked)
  }
}
