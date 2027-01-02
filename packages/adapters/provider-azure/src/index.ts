import { CdnManagementClient } from "@azure/arm-cdn"
import { ManagedIdentityCredential } from "@azure/identity"
import { roomOptions, nodeDns, required } from "@better-apps/provider-node"
import type { DeploymentProvider } from "better-apps"
import { databases } from "./databases.js"
import { deployAzure } from "./deploy.js"
import { frontDoor } from "./domains.js"
import { inspectAzure } from "./inspect.js"
import { planAzure, type AzureOptions } from "./plan.js"
import { blobStorage } from "./storage.js"

export type { AzureOptions, AzureStorage } from "./plan.js"

export { runNode as runAzure } from "@better-apps/provider-node"
export { azureParameters } from "./inspect.js"

/** Choose Azure managed services for the enabled features. */
export function azure(options: AzureOptions): DeploymentProvider {
  return {
    name: "Azure",
    databases,
    plan: (target) => planAzure(options, target),
    inspect: (plan) => inspectAzure(plan, options.subscriptionId),
    apply: deployAzure,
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
          return nodeDns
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
        case "rooms":
          return roomOptions
      }
    }
  }
}

function storageToken() {
  const identity = new ManagedIdentityCredential({ clientId: required("AZURE_CLIENT_ID") })
  return async () => (await identity.getToken("https://storage.azure.com/.default")).token
}
