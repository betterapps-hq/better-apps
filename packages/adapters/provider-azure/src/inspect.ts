import { setTimeout as sleep } from "node:timers/promises"
import { AzureCliCredential } from "@azure/identity"
import type { DeploymentPlan, PlannedResource } from "better-apps"

const management = "https://management.azure.com"
const ownerTag = "better-apps-owner"
const databaseModeTag = "better-apps-database-mode"
const roleTag = (key: string) => "better-apps-" + key
const groupVersion = "2024-03-01"
const types: Record<string, [string, string]> = {
  identity: ["Microsoft.ManagedIdentity/userAssignedIdentities", "2023-01-31"],
  migrator: ["Microsoft.ManagedIdentity/userAssignedIdentities", "2023-01-31"],
  registry: ["Microsoft.ContainerRegistry/registries", "2023-07-01"],
  logs: ["Microsoft.OperationalInsights/workspaces", "2023-09-01"],
  network: ["Microsoft.Network/virtualNetworks", "2024-05-01"],
  environment: ["Microsoft.App/managedEnvironments", "2024-03-01"],
  app: ["Microsoft.App/containerApps", "2024-03-01"],
  migrate: ["Microsoft.App/jobs", "2024-03-01"],
  events: ["Microsoft.App/jobs", "2024-03-01"],
  sweep: ["Microsoft.App/jobs", "2024-03-01"],
  postgres: ["Microsoft.DBforPostgreSQL/flexibleServers", "2024-08-01"],
  dns: ["Microsoft.Network/privateDnsZones", "2020-06-01"],
  vault: ["Microsoft.KeyVault/vaults", "2023-07-01"],
  storage: ["Microsoft.Storage/storageAccounts", "2023-05-01"],
  rooms: ["Microsoft.SignalRService/webPubSub", "2024-03-01"],
  cache: ["Microsoft.Cache/redisEnterprise", "2025-04-01"],
  frontDoor: ["Microsoft.Cdn/profiles", "2024-09-01"]
}
function names(plan: DeploymentPlan, mode: PlannedResource["mode"]) {
  return Object.fromEntries(plan.resources.filter((r) => r.mode === mode).map((r) => [r.key, r.name]))
}

/** Nonsecret inputs for the Bicep modules. Record role names on the group only after successful creation. */
export function azureParameters(plan: DeploymentPlan) {
  if (plan.provider !== "Azure" || plan.resources.some((r) => r.action === "blocked")) {
    throw new Error("Resolve deployment conflicts before preparing Azure parameters.")
  }
  const owner = plan.project + "/" + plan.environment
  const managed = names(plan, "managed")
  return {
    names: managed,
    external: names(plan, "external"),
    owner,
    location: plan.region,
    environment: plan.environment,
    tags: {
      [ownerTag]: owner,
      [databaseModeTag]: plan.database.mode,
      ...Object.fromEntries(Object.entries(managed).map(([key, name]) => [roleTag(key), name]))
    }
  }
}

type Metadata = {
  id: string
  location?: string
  tags?: Record<string, string>
  properties?: { provisioningState?: string; resourceState?: string }
}
type Lookup = (id: string, version: string) => Promise<Metadata | null>

// Container Apps returns display names such as "Australia East" for the location code "australiaeast".
function locationCode(location: string) {
  return location.toLowerCase().replaceAll(" ", "")
}

/** Only retry metadata reads. A missing resource, denied request or ownership mismatch is decisive. */
export async function readMetadata(
  id: string,
  read: () => Promise<Response>,
  wait: (ms: number) => Promise<void> = sleep
) {
  for (let attempt = 0; ; attempt++) {
    let delay = 1000 * 2 ** attempt
    try {
      const response = await read()
      if (attempt >= 2 || ![408, 429, 500, 502, 503, 504].includes(response.status)) {
        return response
      }
      const after = response.headers.get("retry-after")
      if (after !== null) {
        if (!/^\d+$/.test(after) || Number(after) > 30) {
          return response
        }
        delay = Math.max(delay, Number(after) * 1000)
      }
      await response.body?.cancel()
    } catch (error) {
      if (!(error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError"))) {
        throw error
      }
      if (attempt >= 2) {
        throw new Error(`Azure could not check ${id}. Check your connection and try again.`, { cause: error })
      }
    }
    await wait(delay)
  }
}

function managementReader(subscription: string): Lookup {
  const credential = new AzureCliCredential({ subscription, processTimeoutInMs: 60000 })
  const access = credential.getToken(management + "/.default")
  return async (id, version) => {
    const { token } = await access
    const response = await readMetadata(id, () =>
      fetch(management + id + "?api-version=" + version, {
        headers: { authorization: "Bearer " + token },
        redirect: "error",
        signal: AbortSignal.timeout(30000)
      })
    )
    if (response.status === 404) {
      const error = (await response.json()) as { error?: { code?: string } }
      if (
        [
          "ResourceGroupNotFound",
          "ResourceNotFound",
          "ParentResourceNotFound",
          "SecretNotFound",
          "ContainerNotFound",
          "DatabaseNotFound"
        ].includes(error.error?.code ?? "")
      ) {
        return null
      }
    }
    if (!response.ok) {
      throw new Error(
        `Azure could not check ${id} (HTTP ${response.status}). Check the subscription and read permissions.`
      )
    }
    const resource = (await response.json()) as Metadata
    if (resource.id?.toLowerCase() !== id.toLowerCase()) {
      throw new Error("Azure returned a different resource ID.")
    }
    return resource
  }
}

/** A missing name is only a creation candidate. It says nothing about global availability or permission to write. */
export async function inspectAzure(plan: DeploymentPlan, pinned?: string, read?: Lookup): Promise<DeploymentPlan> {
  const selected = process.env.AZURE_SUBSCRIPTION_ID
  const subscription = (pinned ?? selected)?.toLowerCase()
  if (!subscription || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(subscription)) {
    throw new Error("Set AZURE_SUBSCRIPTION_ID to the subscription to inspect.")
  }
  if (selected && selected.toLowerCase() !== subscription) {
    throw new Error("The selected Azure subscription differs from the app configuration.")
  }
  const lookup = read ?? managementReader(subscription)
  const { owner, names } = azureParameters(plan)
  const scope = "/subscriptions/" + subscription + "/resourceGroups/" + names.group
  const group = await lookup(scope, groupVersion)
  const tags = group?.tags ?? {}
  const recordedMode = tags[databaseModeTag] ?? (tags[roleTag("postgres")] ? "managed" : undefined)
  const groupConflict = group && (tags[ownerTag] !== owner || locationCode(group.location ?? "") !== plan.region)
  const result: PlannedResource[] = []
  const children: Record<string, [string, string]> = {
    database: ["postgres", "databases"],
    container: ["storage", "blobServices/default/containers"],
    endpoint: ["frontDoor", "afdEndpoints"],
    password: ["vault", "secrets"],
    adminPassword: ["vault", "secrets"],
    authKey: ["vault", "secrets"],
    webhookKey: ["vault", "secrets"]
  }
  for (const resource of plan.resources) {
    const { key, name } = resource
    const blocked = (reason: string) => result.push({ ...resource, action: "blocked", reason })
    if (key === "database" && recordedMode && recordedMode !== plan.database.mode) {
      blocked(
        "This environment uses a different database owner. Restore its database configuration or choose a new environment."
      )
      continue
    }
    if (resource.mode === "external") {
      result.push({
        ...resource,
        action: "external",
        reason: key === "database" ? resource.purpose : "Supplied separately. Verify access with the resource owner."
      })
      continue
    }
    if (groupConflict) {
      blocked("This resource group belongs to another app, environment or region.")
      continue
    }
    const recorded = tags[roleTag(key)]
    if (recorded && recorded !== name) {
      blocked("The recorded name changed. Restore the original name before deploying.")
      continue
    }
    let observed = group
    const child = children[key]
    if (group && key !== "group") {
      const parent = child?.[0] ?? key
      const [type, version] = types[parent]
      const path = scope + "/providers/" + type + "/" + names[parent] + (child ? "/" + child[1] + "/" + name : "")
      observed = await lookup(path, version)
    }
    if (!observed) {
      if (recorded) {
        blocked("The recorded resource is missing. Recover it before deploying.")
      } else {
        result.push({ ...resource, action: "create" })
      }
      continue
    }
    if (!child && observed.tags?.[ownerTag] !== owner) {
      blocked("A resource with this name has no matching ownership tag.")
    } else if (child && !recorded) {
      blocked("This child resource has no ownership record in the group.")
    } else if (observed.location && !["global", plan.region].includes(locationCode(observed.location))) {
      blocked("The resource is in a different region.")
    } else if (observed.properties?.provisioningState && observed.properties.provisioningState !== "Succeeded") {
      blocked("Azure has not finished provisioning this resource.")
    } else {
      // The Redis cluster can finish several minutes before the database that holds room state.
      if (key === "cache") {
        const database = await lookup(observed.id + "/databases/default", types.cache[1])
        if (
          database?.properties?.provisioningState !== "Succeeded" ||
          database.properties.resourceState !== "Running"
        ) {
          blocked("Check the default Azure Managed Redis database. It must be running before deployment.")
          continue
        }
      }
      result.push({ ...resource, action: "reuse" })
    }
  }
  return { ...plan, account: subscription, resources: result }
}
