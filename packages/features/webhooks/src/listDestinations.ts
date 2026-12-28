import type { Where } from "better-apps"
import { readOwner, requireDestination } from "./access.js"
import type { DestinationPage } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { decodeCursor, toPage } from "./cursor.js"
import { readDestination, toDestinations } from "./destinations.js"
import { refuseInput } from "./errors.js"
import { pageSize, type Parsed } from "./inputs.js"
import type { WebhookDestination } from "./records.js"
import { destinationModel, type DestinationRow } from "./schema.js"
import { is, isIn } from "./where.js"

/** What finds destinations by the app's own data. */
function toConditions(config: Config, filter: Record<string, (string | number | boolean)[]> | undefined): Where[] {
  if (filter && !config.metadata) {
    return refuseInput("This app keeps no `metadata` with a destination.", ["metadata"])
  }
  return Object.entries(filter ?? {}).map(([path, value]) => ({ field: "metadata", path, operator: "in", value }))
}

export async function listDestinations(
  config: Config,
  context: Context,
  { status, metadata, direction = "asc", cursor, limit = pageSize, ...whose }: NonNullable<Parsed<"list">> = {}
): Promise<DestinationPage> {
  const { orgId, allOrgs } = await readOwner(config, context, whose)
  const rows = await context.db.findMany<DestinationRow>({
    model: destinationModel,
    where: [
      is("orgId", orgId),
      is("allOrgs", allOrgs),
      is("removedAt", null),
      ...(status ? [isIn("status", status)] : []),
      ...toConditions(config, metadata)
    ],
    sortBy: [
      { field: "createdAt", direction },
      { field: "id", direction }
    ],
    limit: limit + 1,
    ...(cursor !== undefined && { after: decodeCursor(cursor) })
  })
  const { page, cursor: next } = toPage(rows, limit)
  return { destinations: await toDestinations(context.db, page), cursor: next }
}

export async function getDestination(
  config: Config,
  context: Context,
  { destinationId }: Parsed<"destination">
): Promise<{ destination: WebhookDestination }> {
  const row = await requireDestination(config, context, destinationId)
  return { destination: await readDestination(context.db, row) }
}
