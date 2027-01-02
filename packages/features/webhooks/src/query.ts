import {
  createRepository,
  query,
  mutation,
  command,
  pages,
  type QueryOperation,
  type PageOperation,
  type MutationOperation,
  type CommandOperation,
  type Denial
} from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient, QueryData, CallOptions } from "better-apps/client"
import { accessKey } from "./accessKey"
import {
  createWebhooksClient,
  type InputOf,
  type OutputOf,
  type ReadName,
  type PagedName,
  type WriteName
} from "./client"

export type WebhookQuery<App, K extends ReadName> = QueryOperation<InputOf<App, K>, OutputOf<App, K>>
export type WebhookPage<App, K extends ReadName> = PageOperation<InputOf<App, K>, OutputOf<App, K>>
export type WebhookMutation<App, K extends WriteName> = MutationOperation<InputOf<App, K>, OutputOf<App, K>>
export type WebhookCommand<App, K extends WriteName> = CommandOperation<InputOf<App, K>, OutputOf<App, K>>

type WebhookReader<App> = {
  webhooks: {
    [K in ReadName]: (input: InputOf<App, K>, options: CallOptions) => Promise<OutputOf<App, K>>
  }
}

export function createWebhooksRepository<App = BetterApp>() {
  function permission<K extends ReadName>(name: K) {
    return (input: InputOf<App, K>, status: Denial["status"], action: string) =>
      accessKey(name, input as QueryData, { status, name: action as ReadName })
  }
  function load<K extends ReadName>(name: K) {
    return (client: object, input: InputOf<App, K>, signal: AbortSignal, cursor?: string | null) => {
      const { webhooks } = client as WebhookReader<App>
      return webhooks[name](cursor ? { ...input, cursor } : input, { signal })
    }
  }
  function read<K extends Exclude<ReadName, PagedName>>(name: K): WebhookQuery<App, K> {
    return query<InputOf<App, K>, OutputOf<App, K>>("webhooks", name, { read: load(name), access: permission(name) })
  }
  function list<K extends PagedName>(name: K): WebhookPage<App, K> {
    return pages<InputOf<App, K>, OutputOf<App, K>>("webhooks", name, {
      read: load(name),
      access: permission(name)
    })
  }
  function change<K extends WriteName>(name: K) {
    return {
      write: (client: object, input: InputOf<App, K>) =>
        createWebhooksClient<App>(client as BetterAppsClient<App>).write(name, input),
      invalidates: []
    }
  }
  function write<K extends WriteName>(name: K): WebhookMutation<App, K> {
    return mutation("webhooks", name, change(name))
  }
  function secret<K extends WriteName>(name: K): WebhookCommand<App, K> {
    return command("webhooks", name, change(name))
  }
  return createRepository({
    feature: "webhooks",
    endpoints: {
      listWebhookEventTypes: read("listEventTypes"),
      webhookEventType: read("getEventType"),
      listQueueTypes: read("listQueueTypes"),
      queueType: read("getQueueType"),
      listDestinations: list("list"),
      destination: read("get"),
      createDestination: secret("create"),
      updateDestination: write("update"),
      removeDestination: write("remove"),
      listDestinationSecrets: read("listSecrets"),
      destinationSecret: read("getSecret"),
      rotateDestinationSecret: secret("rotateSecret"),
      removeDestinationSecret: write("removeSecret"),

      listDeliveries: list("listDeliveries"),
      listSubjectDeliveries: list("listSubjectDeliveries"),
      delivery: read("getDelivery"),
      listAttempts: list("listAttempts"),
      attempt: read("getAttempt"),
      sendTest: write("sendTest"),
      resend: write("resend"),

      listSources: read("listSources"),
      source: read("getSource"),
      listSourceEvents: list("listSourceEvents"),
      listConnections: list("listConnections"),
      connection: read("getConnection"),
      createConnection: secret("createConnection"),
      updateConnection: write("updateConnection"),
      removeConnection: write("removeConnection"),
      listConnectionSecrets: read("listConnectionSecrets"),
      connectionSecret: read("getConnectionSecret"),
      addConnectionSecret: secret("addConnectionSecret"),
      removeConnectionSecret: write("removeConnectionSecret"),
      listConnectionEvents: list("listConnectionEvents"),
      receivedEvent: read("getReceivedEvent"),
      updateReceivedEvent: write("updateReceivedEvent")
    }
  })
}
