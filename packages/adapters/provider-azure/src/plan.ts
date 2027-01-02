import type { DeploymentPlan, DeploymentTarget } from "better-apps"
import { deploymentResources } from "better-apps/deployment"
import { managedEngine } from "./databases.js"

export type AzureStorage =
  | { name?: string; containerName?: string; existing?: never }
  | { existing: { accountName: string; containerName: string }; name?: never; containerName?: never }

export type AzureOptions = {
  region: string
  /** Build the TanStack Start site beside the app config and bind a stable Better Auth secret. */
  web?: "tanstack-start"
  /** Pin the subscription for names that must be globally unique. */
  subscriptionId?: string
  storage?: AzureStorage
}

function validate(value: string, rule: RegExp, what: string) {
  if (typeof value !== "string" || !rule.test(value)) {
    throw new Error(`Invalid ${what}.`)
  }
  return value
}

export function planAzure(options: AzureOptions, target: DeploymentTarget): DeploymentPlan {
  const { requirements: needs } = target
  if (needs.rooms && target.database.mode !== "managed") {
    throw new Error("Use managed PostgreSQL for Collaboration or supply your own room host.")
  }
  const region = validate(
    options.region,
    /^[a-z][a-z0-9]{1,49}$/,
    "Azure region. Use a location code such as australiaeast"
  )
  const account =
    options.subscriptionId === undefined
      ? ""
      : validate(
          options.subscriptionId,
          /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i,
          "Azure subscription ID"
        ).toLowerCase()
  const { resources, add, name, externalDatabase } = deploymentResources(target, "azure", account)
  add("group", "Resource group", name("rg"), "Isolate this environment")
  add("identity", "Managed identity", name("app-id"), "Access services from the app and its jobs")
  add("registry", "Container Registry", name("acr", 50, true), "Store release images")
  add("logs", "Log Analytics workspace", name("logs"), "Collect application and job logs")
  add("network", "Virtual network", name("net"), "Connect the app and private services")
  add("environment", "Container Apps environment", name("env", 32), "Run web and scheduled workloads")
  add("app", "Container App", name("app", 32), "Serve HTTPS requests")
  const engine = managedEngine(target.database)
  if (engine) {
    engine.resources({ add, name })
  } else {
    externalDatabase()
  }
  if (engine || needs.webhookKey || options.web) {
    add("vault", "Key Vault", name("kv", 24), "Keep credentials across releases")
    engine?.secrets({ add, name })
    if (options.web || needs.rooms) {
      add(
        "authKey",
        "Key Vault secret",
        "better-auth-secret",
        needs.rooms ? "Authenticate the app and its Collaboration server" : "Sign Better Auth sessions"
      )
    }
    if (needs.webhookKey) {
      add("webhookKey", "Key Vault secret", "webhook-key", "Encrypt webhook credentials")
    }
  }
  add("events", "Container Apps job", name("events", 32), "Deliver queued events and retries every minute")
  if (needs.sweep) {
    add("sweep", "Container Apps job", name("sweep", 32), "Clean up incomplete attachments every 15 minutes")
  }
  if (needs.storage) {
    const storage = options.storage
    if (storage?.existing && (storage.name !== undefined || storage.containerName !== undefined)) {
      throw new Error("Choose either managed storage names or an existing container.")
    }
    const mode = storage?.existing ? "external" : "managed"
    const accountName = storage?.existing ? storage.existing.accountName : (storage?.name ?? name("st", 24, true))
    const container = storage?.existing ? storage.existing.containerName : (storage?.containerName ?? "attachments")
    add(
      "storage",
      "Storage account",
      validate(accountName, /^[a-z0-9]{3,24}$/, "storage account name. Use 3 to 24 lowercase letters or digits"),
      "Store attachment bytes",
      mode
    )
    add(
      "container",
      "Blob container",
      validate(
        container,
        /^(?=.{3,63}$)[a-z0-9]+(?:-[a-z0-9]+)*$/,
        "blob container name. Use 3 to 63 lowercase letters, digits and single hyphens"
      ),
      "Keep files private",
      mode
    )
  } else if (options.storage) {
    throw new Error("Remove the Azure storage override or enable attachments without a storage adapter.")
  }
  if (needs.hostnames || needs.subdomains) {
    add("frontDoor", "Front Door profile", name("edge"), "Route tenant traffic and serve TLS")
    add(
      "endpoint",
      "Front Door endpoint",
      name("hosts", 46),
      needs.hostnames ? "Serve customer domains" : "Serve organization subdomains"
    )
  }
  return { ...target, ...(options.web ? { web: options.web } : {}), provider: "Azure", region, resources }
}
