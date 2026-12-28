import type { DatabaseAdapter, OrgEvent } from "better-apps"
import type { Config } from "./config.js"
import { choseOneOf, isListening } from "./handleEvent.js"
import { destinationModel, subscriptionModel, type DestinationRow, type SubscriptionRow } from "./schema.js"
import { is, isIn } from "./where.js"

type Asked = Pick<DestinationRow, "id" | "orgId" | "allOrgs">

/**
 * Which events at least one destination chose, so core saves them. Every change in the app asks this, so it's one small
 * query, and a second one only when a call has events of several types that somebody chose.
 */
export async function wantEvents(
  config: Config,
  events: readonly OrgEvent[],
  { db }: { db: DatabaseAdapter }
): Promise<boolean[]> {
  const possible = events.filter((event) => !event.silent && config.isOffered(event))
  if (possible.length === 0) {
    return events.map(() => false)
  }
  const types = [...new Set(possible.map(({ type }) => type))]
  const orgIds = [...new Set(possible.map(({ orgId }) => orgId))].filter((orgId) => orgId !== null)
  const found = await db.findMany<Asked>({
    model: destinationModel,
    where: [isListening, choseOneOf(types)],
    // Those outside any organization, and those for all of them, have none.
    matchAny: [...(orgIds.length > 0 ? [[isIn("orgId", orgIds)]] : []), [is("orgId", null)]],
    select: ["id", "orgId", "allOrgs"]
  })
  if (found.length === 0) {
    return events.map(() => false)
  }
  const chose = types.length === 1 ? () => true : await readChoices(db, found, types)
  return events.map(
    (event) =>
      possible.includes(event) &&
      found.some(({ id, orgId, allOrgs }) => (allOrgs || orgId === event.orgId) && chose(id, event.type))
  )
}

async function readChoices(db: DatabaseAdapter, destinations: readonly Asked[], types: readonly string[]) {
  const subscriptions = await db.findMany<Pick<SubscriptionRow, "destinationId" | "eventType">>({
    model: subscriptionModel,
    where: [
      isIn(
        "destinationId",
        destinations.map(({ id }) => id)
      ),
      isIn("eventType", [...types, "*"])
    ],
    select: ["destinationId", "eventType"]
  })
  const chosen = new Set(subscriptions.map(({ destinationId, eventType }) => `${destinationId} ${eventType}`))
  return (id: string, type: string) => chosen.has(`${id} ${type}`) || chosen.has(`${id} *`)
}
