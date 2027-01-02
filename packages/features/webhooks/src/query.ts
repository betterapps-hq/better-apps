import { createRepository, dispatch } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { createWebhooksClient, type WriteName, type InputOf, type OutputOf } from "./client"
import { webhookReads } from "./queries"

export type { Reads } from "./queries"
export type Writes<App> = { [K in WriteName]: { input: InputOf<App, K>; output: OutputOf<App, K> } }

export function createWebhooksRepository<App = BetterApp>() {
  return createRepository({
    reads: webhookReads<App>(),
    workflow: dispatch<Writes<App>>(createWebhooksClient<App>)
  }).endpoints((build) => ({
    createDestination: build.command("create"),
    updateDestination: build.mutation("update"),
    removeDestination: build.mutation("remove"),
    rotateDestinationSecret: build.command("rotateSecret"),
    removeDestinationSecret: build.mutation("removeSecret"),
    sendTest: build.mutation("sendTest"),
    resend: build.mutation("resend"),
    createConnection: build.command("createConnection"),
    updateConnection: build.mutation("updateConnection"),
    removeConnection: build.mutation("removeConnection"),
    addConnectionSecret: build.command("addConnectionSecret"),
    removeConnectionSecret: build.mutation("removeConnectionSecret"),
    updateReceivedEvent: build.mutation("updateReceivedEvent")
  }))
}
