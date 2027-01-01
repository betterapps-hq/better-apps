import { createHash } from "node:crypto"
import type { DeploymentPlan, DeploymentTarget, PlannedResource } from "better-apps"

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
  const { project, environment, requirements: needs } = target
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
  const resources: PlannedResource[] = []
  function add(key: string, service: string, name: string, purpose: string, mode: PlannedResource["mode"] = "managed") {
    resources.push({ key, service, name, purpose, mode })
  }
  // Shortening never removes entropy. Include the original components even if two readable stems coincide.
  function name(role: string, max = 63, compact = false) {
    const suffix = createHash("sha256")
      .update(JSON.stringify(["azure", account, project, environment, role]))
      .digest("hex")
      .slice(0, 10)
    const join = compact ? "" : "-"
    const stem = [project, environment].join(join)
    const end = join + role + join + suffix
    return (compact ? stem.replaceAll("-", "") : stem).slice(0, max - end.length).replace(/-$/, "") + end
  }
  add("group", "Resource group", name("rg"), "Isolate this environment")
  add("identity", "Managed identity", name("app-id"), "Access services from the app and its jobs")
  add("registry", "Container Registry", name("acr", 50, true), "Store release images")
  add("logs", "Log Analytics workspace", name("logs"), "Collect application and job logs")
  add("network", "Virtual network", name("net"), "Connect the app and private services")
  add("environment", "Container Apps environment", name("env", 32), "Run web and scheduled workloads")
  add("app", "Container App", name("app", 32), "Serve HTTPS requests")
  if (target.database === "provider") {
    add("postgres", "PostgreSQL Flexible Server", name("pg"), "Store application records and pending events")
    add("database", "PostgreSQL database", "betterapps", "Share tables across enabled features")
    add("migrator", "Managed identity", name("migrate-id"), "Keep migration credentials separate from the app")
    add("migrate", "Container Apps job", name("migrate", 32), "Apply reviewed SQL before a rollout")
    add(
      "dns",
      "Private DNS zone",
      name("db") + ".postgres.database.azure.com",
      "Resolve the private PostgreSQL endpoint"
    )
  } else {
    add("database", "Database", "app adapter", "Use the configured database", "external")
  }
  if (target.database === "provider" || needs.webhookKey) {
    add("vault", "Key Vault", name("kv", 24), "Keep credentials across releases")
    if (target.database === "provider") {
      add("password", "Key Vault secret", "postgres-password", "Authenticate database connections")
      add("adminPassword", "Key Vault secret", "postgres-admin", "Authenticate the migration job")
    }
    if (options.web) {
      add("authKey", "Key Vault secret", "better-auth-secret", "Sign Better Auth sessions")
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
  if (needs.rooms) {
    add("rooms", "Web PubSub", name("rooms"), "Handle live presence connections")
    add("cache", "Azure Managed Redis", name("cache"), "Coordinate presence across replicas")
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
  return { ...target, provider: "Azure", region, resources }
}
