import { CdnManagementClient } from "@azure/arm-cdn"
import { ManagedIdentityCredential } from "@azure/identity"
import { WebPubSubServiceClient } from "@azure/web-pubsub"
import type { DeploymentProvider } from "better-apps"
import { coordinate } from "./coordinator.js"
import { databases } from "./databases.js"
import { deployAzure } from "./deploy.js"
import { azureDns } from "./dns.js"
import { frontDoor } from "./domains.js"
import { required } from "./environment.js"
import { inspectAzure } from "./inspect.js"
import { planAzure, type AzureOptions } from "./plan.js"
import { webPubSubRooms } from "./rooms.js"
import { blobStorage } from "./storage.js"

export type { AzureOptions, AzureStorage } from "./plan.js"

export { runAzure } from "./runtime.js"
export { azureParameters } from "./inspect.js"

/** Choose Azure managed services for the enabled features. */
export function azure(options: AzureOptions): DeploymentProvider {
  let rooms: ReturnType<typeof webPubSubRooms> | undefined
  return {
    name: "Azure",
    databases,
    plan: (target) => planAzure(options, target),
    inspect: (plan) => inspectAzure(plan, options.subscriptionId),
    apply: deployAzure,
    handle(request) {
      if (rooms && new URL(request.url).pathname === "/_better-apps/presence") {
        return rooms.handle(request)
      }
    },
    binding(key) {
      switch (key) {
        case "storage":
          return blobStorage(
            required("BETTER_APPS_STORAGE_ACCOUNT"),
            required("BETTER_APPS_STORAGE_CONTAINER"),
            storageToken()
          )
        case "webhookKey":
          return required("BETTER_APPS_WEBHOOK_KEY")
        case "dns":
          return azureDns
        case "hostnames":
          return frontDoor(
            new CdnManagementClient(
              new ManagedIdentityCredential({ clientId: required("AZURE_CLIENT_ID") }),
              required("AZURE_SUBSCRIPTION_ID")
            ),
            {
              group: required("BETTER_APPS_RESOURCE_GROUP"),
              profile: required("BETTER_APPS_FRONT_DOOR"),
              endpoint: required("BETTER_APPS_ENDPOINT"),
              target: required("BETTER_APPS_TARGET"),
              originGroupId: required("BETTER_APPS_ORIGIN_GROUP")
            }
          )
        case "rooms": {
          const host = required("BETTER_APPS_PUBSUB_HOST")
          const secret = required("BETTER_APPS_PUBSUB_KEY")
          const client = new WebPubSubServiceClient(
            `Endpoint=https://${host};AccessKey=${secret};Version=1.0;`,
            "presence"
          )
          rooms = webPubSubRooms(
            host,
            secret,
            {
              url: async (userId) => (await client.getClientAccessToken({ userId, expirationTimeInMinutes: 1 })).url,
              send: (id, message) => client.sendToConnection(id, message, { contentType: "text/plain" }),
              close: (id) => client.closeConnection(id)
            },
            coordinate(required("BETTER_APPS_REDIS_HOST"), required("BETTER_APPS_REDIS_KEY"))
          )
          return rooms.adapter
        }
      }
    }
  }
}

function storageToken() {
  const identity = new ManagedIdentityCredential({ clientId: required("AZURE_CLIENT_ID") })
  return async () => (await identity.getToken("https://storage.azure.com/.default")).token
}
