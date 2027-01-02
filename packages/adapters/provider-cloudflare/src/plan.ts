import type { DeploymentPlan, DeploymentTarget } from "better-apps"
import { deploymentResources } from "better-apps/deployment"
import type { CloudflareOptions } from "./index.js"

export function planCloudflare(options: CloudflareOptions, target: DeploymentTarget): DeploymentPlan {
  const { accountId, storage } = options
  if (accountId !== undefined && !/^[a-f\d]{32}$/i.test(accountId)) {
    throw new Error("Use the 32 hexadecimal characters of your Cloudflare account ID.")
  }
  const { requirements: needs } = target
  const { resources, add, name, externalDatabase } = deploymentResources(
    target,
    "cloudflare",
    accountId?.toLowerCase() ?? ""
  )
  add("app", "Cloudflare Worker", name("app"), "Serve requests and run scheduled jobs")
  if (target.database.mode === "managed") {
    add("database", "D1 database", name("db"), "Bind DB for application records and pending events")
  } else {
    externalDatabase()
  }
  add("events", "Cron Trigger", "* * * * *", "Deliver queued events and retries every minute")
  if (needs.sweep) {
    add("sweep", "Cron Trigger", "*/15 * * * *", "Clean up incomplete attachments every 15 minutes")
  }
  if (needs.storage) {
    if (storage?.existing && storage.name !== undefined) {
      throw new Error("Choose either a managed bucket name or an existing R2 bucket.")
    }
    const bucket = storage?.existing ? storage.existing.bucketName : (storage?.name ?? name("files"))
    if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
      throw new Error("Use 3 to 63 lowercase letters, digits or internal hyphens for the R2 bucket name.")
    }
    add(
      "storage",
      "R2 bucket",
      bucket,
      "Bind FILES for private attachments",
      storage?.existing ? "external" : "managed"
    )
  } else if (storage) {
    throw new Error("Remove the R2 override or enable attachments without a storage adapter.")
  }
  if (needs.rooms) {
    add("rooms", "Durable Object", "CollaborationRoom", "Bind a Durable Object for each active record")
    add("roomKey", "Worker secret", "BETTER_APPS_ROOM_KEY", "Scope participant identities to each room")
  }
  if (needs.webhookKey) {
    add("webhookKey", "Worker secret", "BETTER_APPS_WEBHOOK_KEY", "Encrypt webhook credentials")
  }
  if (needs.hostnames) {
    add(
      "hostnames",
      "Cloudflare for SaaS",
      "CLOUDFLARE_ZONE",
      "Supply a zone with a fallback origin and CNAME target",
      "external"
    )
    add("token", "Worker secret", "CLOUDFLARE_API_TOKEN", "Manage custom hostnames in the SaaS zone", "external")
  }
  if (needs.subdomains) {
    add("wildcard", "Wildcard DNS record", "subdomain zone", "Route organization subdomains to the Worker", "external")
  }
  return { ...target, provider: "Cloudflare", region: "global", resources }
}
