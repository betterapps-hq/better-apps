import type { RemovalStep } from "./calls.js"
import type { Config } from "./config.js"
import { toConnections } from "./connections.js"
import type { Context } from "./context.js"
import { deletedAtOnce, deletePart, deleteSome } from "./deletePart.js"
import { toDestinations } from "./destinations.js"
import { eraseEvents } from "./eraseEvents.js"
import type { Parsed } from "./inputs.js"
import { toConnectionRemovalWrites } from "./removeConnection.js"
import { toRemovalWrites } from "./removeDestination.js"
import {
  connectionModel,
  destinationModel,
  eventModel,
  receivedEventModel,
  type ConnectionRow,
  type DestinationRow
} from "./schema.js"
import { is, isNot } from "./where.js"

/** The most destinations or connections that are taken away in one part. */
const removedAtOnce = 100

/**
 * Removes a part of what an organization has: first its destinations and connections, so nothing more is sent or comes
 * in, then their logs, then its events, which are also in the logs of destinations that hear from every organization,
 * and then what the app's own services sent about it.
 */
export async function removeOrganization(
  config: Config,
  { db, emit }: Context,
  { orgId, exceptEventId }: Parsed<"organization">
): Promise<RemovalStep> {
  const isTheirs = is("orgId", orgId)
  const present = { where: [isTheirs, is("removedAt", null)], limit: removedAtOnce }
  const destinationRows = await db.findMany<DestinationRow>({ model: destinationModel, ...present })
  if (destinationRows.length > 0) {
    const destinations = await toDestinations(db, destinationRows)
    destinations.forEach((destination) => emit("destination.removed", { destination }))
    await db.batch(toRemovalWrites(destinationRows.map(({ id }) => id)))
    return { done: false }
  }
  const connectionRows = await db.findMany<ConnectionRow>({ model: connectionModel, ...present })
  if (connectionRows.length > 0) {
    const connections = await toConnections(config, db, connectionRows)
    connections.forEach((connection) => emit("connection.removed", { connection }))
    await db.batch(toConnectionRemovalWrites(connectionRows.map(({ id }) => id)))
    return { done: false }
  }
  for (const model of [destinationModel, connectionModel] as const) {
    const removed = await db.findOne<{ id: string }>({ model, where: [isTheirs], select: ["id"] })
    if (removed) {
      await deletePart(db, model, removed.id)
      return { done: false }
    }
  }
  const events = await db.findMany<{ id: string }>({
    model: eventModel,
    where: [isTheirs, ...(exceptEventId === undefined ? [] : [isNot("id", exceptEventId)])],
    limit: deletedAtOnce,
    select: ["id"]
  })
  await eraseEvents(
    db,
    events.map(({ id }) => id)
  )
  const done = events.length < deletedAtOnce && (await deleteSome(db, receivedEventModel, [isTheirs]))
  return { done }
}

/** Takes somebody's id off the destinations and connections they added. Those stay, since they're the organization's. */
export async function removeUser(_config: Config, { db }: Context, { userId }: Parsed<"user">): Promise<RemovalStep> {
  await Promise.all(
    [destinationModel, connectionModel].map(async (model) =>
      db.updateMany({ model, where: [is("createdBy", userId)], update: { createdBy: null } })
    )
  )
  return { done: true }
}
