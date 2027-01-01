import { BetterAppsClientError, queryKey, type QueryData, type QueryOptions } from "better-apps/client"
import type { webhooksHttp } from "./http.js"

type Routes = typeof webhooksHttp
type ReadRoute = { [Name in keyof Routes]: Routes[Name]["method"] extends "GET" ? Name : never }[keyof Routes]

/** Every read must declare which permission grants access. The catalog and payloads can use either. */
const access = {
  list: "organization",
  get: "organization",
  listSecrets: "organization",
  getSecret: "organization",
  listDeliveries: "organization",
  listSubjectDeliveries: "organization",
  getDelivery: "organization",
  listAttempts: "organization",
  getAttempt: "organization",
  listEventTypes: "organization",
  getEventType: "organization",
  listQueueTypes: "organization",
  getQueueType: "organization",
  listConnections: "organization",
  getConnection: "organization",
  listConnectionSecrets: "organization",
  getConnectionSecret: "organization",
  listConnectionEvents: "organization",
  listSources: "catalog",
  getSource: "catalog",
  listSourceEvents: "sources",
  getReceivedEvent: "payload"
} satisfies Record<ReadRoute, "organization" | "sources" | "catalog" | "payload">

/** The calls that only read. The store has their answers. */
export type ReadName = keyof typeof access

/** A missing child, such as a secret, doesn't mean its parent is gone. */
function resourceKey(name: ReadName, input: QueryData, missing: ReadName) {
  if ("destinationId" in input && missing !== "getSecret") {
    return queryKey("destination", { id: input.destinationId })
  }
  if ("connectionId" in input && missing !== "getConnectionSecret") {
    return queryKey("connection", { id: input.connectionId })
  }
  if ("deliveryId" in input && missing !== "getAttempt") {
    return queryKey("delivery", { id: input.deliveryId })
  }
  if (name === "listSourceEvents") {
    return queryKey(name, { source: input.source })
  }
  return queryKey(name, input)
}

/** A 401 ends the session. A 404 affects just one resource. A 403 follows the permission that was lost. */
export const accessKey: NonNullable<QueryOptions<ReadName>["accessKey"]> = (name, input, refusal) => {
  if (refusal.status === 401) {
    return "session"
  }
  if (refusal.status === 404) {
    return resourceKey(name, input, refusal.name)
  }

  const denied = access[refusal.name]
  // Browsing the catalog needs either permission, so a denial rules out both.
  if (denied === "catalog") {
    return "session"
  }
  const permission = access[name]
  if (permission === "catalog" || permission === "payload") {
    return denied === "sources" ? "sources" : "organization"
  }
  return permission
}

const gone = new BetterAppsClientError("NOT_FOUND", "It was removed.", { status: 404 })
const hidden = new BetterAppsClientError("NOT_FOUND", "We couldn’t find this record.", { status: 404 })

/** A forbidden list must not reveal whether an individual record exists. */
export function errorFor(removedIds: ReadonlySet<unknown>): NonNullable<QueryOptions<ReadName>["errorFor"]> {
  return (input, relatedStatus) => {
    if (
      relatedStatus === 403 &&
      ["destinationId", "connectionId", "deliveryId", "receivedEventId"].some((id) => id in input)
    ) {
      return hidden
    }
    return Object.values(input).some((value) => removedIds.has(value)) ? gone : undefined
  }
}
