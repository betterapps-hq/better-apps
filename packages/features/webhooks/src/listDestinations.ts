import { readPage, type Where } from "better-apps"
import { readOwner, requireDestination } from "./access"
import type { DestinationPage } from "./calls"
import type { Config } from "./config"
import type { Context } from "./context"
import { toDestinationsWithCounts } from "./destinations"
import { refuseInput } from "./errors"
import type { Parsed } from "./inputs"
import type { WebhookDestinationWithCounts } from "./records"
import { destinationModel, type DestinationRow } from "./schema"
import { is, isIn } from "./where"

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
  { status, metadata, direction = "asc", cursor, limit, ...whose }: NonNullable<Parsed<"list">> = {}
): Promise<DestinationPage> {
  const { orgId, allOrgs } = await readOwner(config, context, whose)
  const { items, cursor: next } = await readPage<DestinationRow>(context.db, {
    model: destinationModel,
    where: [
      is("orgId", orgId),
      is("allOrgs", allOrgs),
      is("removedAt", null),
      ...(status ? [isIn("status", status)] : []),
      ...toConditions(config, metadata)
    ],
    sortBy: { field: "createdAt", direction },
    cursor,
    limit
  })
  return { destinations: await toDestinationsWithCounts(context.db, items), cursor: next }
}

export async function getDestination(
  config: Config,
  context: Context,
  { destinationId }: Parsed<"destination">
): Promise<{ destination: WebhookDestinationWithCounts }> {
  const row = await requireDestination(config, context, destinationId)
  const [destination] = await toDestinationsWithCounts(context.db, [row])
  return { destination: destination! }
}
