import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { refuseInput, WebhooksError } from "./errors.js"
import { deliveryModel, destinationModel, type DeliveryRow, type DestinationRow } from "./schema.js"
import { is } from "./where.js"

type Caller = Pick<Context, "actor" | "trusted">

export function requireActor({ actor }: Caller) {
  if (!actor) {
    throw new WebhooksError("UNAUTHENTICATED", "Sign in to manage webhooks.")
  }
  return actor
}

/** Refuses whoever can't manage the destinations of their own organization. The app's own server code always can. */
export async function requireManager(config: Config, caller: Caller): Promise<void> {
  if (caller.trusted) {
    return
  }
  const actor = requireActor(caller)
  if (!(await config.canManage({ actor, orgId: actor.orgId }))) {
    throw new WebhooksError("FORBIDDEN", "You can't manage this organization's webhooks.")
  }
}

/** Whose destinations a list or a new one is about. */
export type Owner = { orgId: string | null; allOrgs: boolean }

/** Finds out whose destinations a call is about. It's the caller's own organization, unless server code says whose. */
export async function readOwner(
  config: Config,
  context: Caller,
  { orgId, allOrgs }: { orgId?: string | null | undefined; allOrgs?: boolean | undefined }
): Promise<Owner> {
  if (!context.trusted) {
    if (orgId !== undefined) {
      return refuseInput("Leave out `orgId`. It's always the caller's own organization.", ["orgId"])
    }
    if (allOrgs !== undefined) {
      return refuseInput("Leave out `allOrgs`. Only the app's own server code can send it.", ["allOrgs"])
    }
    await requireManager(config, context)
    return { orgId: requireActor(context).orgId, allOrgs: false }
  }
  if (allOrgs) {
    return orgId === undefined || orgId === null
      ? { orgId: null, allOrgs: true }
      : refuseInput("Pass `orgId` or `allOrgs`, not both.", ["orgId"])
  }
  // Otherwise a script would make a destination that belongs to nobody and never hears anything.
  return orgId === undefined
    ? refuseInput("Pass an `orgId`, or `allOrgs: true`. In an app without organizations, `orgId` is null.", ["orgId"])
    : { orgId, allOrgs: false }
}

/**
 * Reads a destination that the caller can manage. For anyone else it isn't there, so nobody finds out what another
 * organization has.
 */
export async function requireDestination(
  config: Config,
  context: Context,
  destinationId: string
): Promise<DestinationRow> {
  if (!context.trusted) {
    requireActor(context)
  }
  const row = await findManaged(config, context, destinationId)
  if (!row) {
    throw notFound()
  }
  return row
}

/** Reads a delivery to a destination that the caller can manage, with that destination. */
export async function requireDelivery(
  config: Config,
  context: Context,
  deliveryId: string
): Promise<{ delivery: DeliveryRow; destination: DestinationRow }> {
  if (!context.trusted) {
    requireActor(context)
  }
  const delivery = await context.db.findOne<DeliveryRow>({ model: deliveryModel, where: [is("id", deliveryId)] })
  const destination = delivery && (await findManaged(config, context, delivery.destinationId))
  if (!destination) {
    throw notFound("delivery")
  }
  return { delivery, destination }
}

/** A destination, unless it was removed or the caller can't manage it. */
async function findManaged(config: Config, context: Context, id: string): Promise<DestinationRow | null> {
  const row = await context.db.findOne<DestinationRow>({ model: destinationModel, where: [is("id", id)] })
  return row && !row.removedAt && (await canManage(config, context, row)) ? row : null
}

async function canManage(config: Config, { actor, trusted }: Caller, { orgId, allOrgs }: Owner): Promise<boolean> {
  return trusted || (actor !== null && !allOrgs && actor.orgId === orgId && (await config.canManage({ actor, orgId })))
}

export const notFound = (what = "destination") => new WebhooksError("NOT_FOUND", `There's no such ${what}.`)
