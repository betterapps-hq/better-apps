import type { DatabaseAdapter } from "better-apps"
import type { RemovalStep } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { toDestinations } from "./destinations.js"
import type { Parsed } from "./inputs.js"
import { deletedAtOnce, deletePart, toRemovalWrites } from "./removeDestination.js"
import { destinationModel, eventModel, receivedEventModel, type DestinationRow } from "./schema.js"
import { is, isIn } from "./where.js"

/** The most destinations that are taken away in one part. */
const destinationsAtOnce = 100

/** Deletes a part of the events that are about an organization, and says whether that was the last part. */
async function deleteEvents(db: DatabaseAdapter, model: string, orgId: string): Promise<boolean> {
  const rows = await db.findMany<{ id: string }>({
    model,
    where: [is("orgId", orgId)],
    limit: deletedAtOnce,
    select: ["id"]
  })
  if (rows.length > 0) {
    const ids = rows.map(({ id }) => id)
    await db.deleteMany({ model, where: [isIn("id", ids)] })
  }
  return rows.length < deletedAtOnce
}

/**
 * Removes a part of what an organization has: first its destinations, so nothing more is sent, then their logs, then its
 * events, which are also in the logs of destinations that hear from every organization, and then what came in about it.
 */
export async function removeOrganization(
  _config: Config,
  { db, emit }: Context,
  { orgId }: Parsed<"organization">
): Promise<RemovalStep> {
  const present = await db.findMany<DestinationRow>({
    model: destinationModel,
    where: [is("orgId", orgId), is("removedAt", null)],
    limit: destinationsAtOnce
  })
  if (present.length > 0) {
    const destinations = await toDestinations(db, present)
    destinations.forEach((destination) => emit("destination.removed", { destination }))
    await db.batch(toRemovalWrites(present.map(({ id }) => id)))
    return { done: false }
  }
  const removed = await db.findOne<{ id: string }>({
    model: destinationModel,
    where: [is("orgId", orgId)],
    select: ["id"]
  })
  if (removed) {
    await deletePart(db, removed.id)
    return { done: false }
  }
  const done = (await deleteEvents(db, eventModel, orgId)) && (await deleteEvents(db, receivedEventModel, orgId))
  return { done }
}

/** Takes somebody's id off the destinations they added, which stay, since they belong to the organization. */
export async function removeUser(_config: Config, { db }: Context, { userId }: Parsed<"user">): Promise<RemovalStep> {
  await db.updateMany({ model: destinationModel, where: [is("createdBy", userId)], update: { createdBy: null } })
  return { done: true }
}
