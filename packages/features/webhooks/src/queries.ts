import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { CallOptions, QueryData } from "better-apps/client"
import { accessKey } from "./accessKey"
import type { InputOf, OutputOf, ReadName, PagedName } from "./client"

type Reader = { webhooks: Record<ReadName, (input: QueryData, options: CallOptions) => Promise<unknown>> }
export type Reads<App> = { [K in ReadName]: { input: InputOf<App, K>; output: OutputOf<App, K> } }

export function webhookReads<App = BetterApp>() {
  return createRepository<Reads<App>, PagedName>({
    feature: "webhooks",
    access: accessKey,
    read: (client, name, input, signal) => (client as Reader).webhooks[name](input, { signal })
  }).endpoints((build) => ({
    listWebhookEventTypes: build.query("listEventTypes"),
    webhookEventType: build.query("getEventType"),
    listQueueTypes: build.query("listQueueTypes"),
    queueType: build.query("getQueueType"),
    listDestinations: build.infiniteQuery("list", { rows: "destinations" }),
    destination: build.query("get"),
    listDestinationSecrets: build.query("listSecrets"),
    destinationSecret: build.query("getSecret"),
    listDeliveries: build.infiniteQuery("listDeliveries", { rows: "deliveries" }),
    listSubjectDeliveries: build.infiniteQuery("listSubjectDeliveries", { rows: "deliveries" }),
    delivery: build.query("getDelivery"),
    listAttempts: build.infiniteQuery("listAttempts", { rows: "attempts" }),
    attempt: build.query("getAttempt"),
    listSources: build.query("listSources"),
    source: build.query("getSource"),
    listSourceEvents: build.infiniteQuery("listSourceEvents", { rows: "receivedEvents" }),
    listConnections: build.infiniteQuery("listConnections", { rows: "connections" }),
    connection: build.query("getConnection"),
    listConnectionSecrets: build.query("listConnectionSecrets"),
    connectionSecret: build.query("getConnectionSecret"),
    listConnectionEvents: build.infiniteQuery("listConnectionEvents", { rows: "receivedEvents" }),
    receivedEvent: build.query("getReceivedEvent")
  }))
}
