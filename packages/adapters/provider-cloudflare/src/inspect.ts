import type { DeploymentPlan, PlannedResource } from "better-apps"
import type { Command } from "./cli.js"

type Binding = { name: string; type: string; text?: string; id?: string; bucket_name?: string }
type Version = { bindings: Binding[] }
type Database = { name: string; uuid: string }
type State = { owner: string; database: string; bucket?: string; rooms?: boolean; webhook?: boolean }
export const metadata = "BETTER_APPS_DEPLOYMENT"

export function ownership(plan: DeploymentPlan, database?: string): State {
  return {
    owner: plan.project + "/" + plan.environment,
    database: database ?? "external",
    bucket: plan.resources.find((r) => r.key === "storage" && r.mode === "managed")?.name,
    rooms: !!plan.requirements.rooms,
    webhook: !!plan.requirements.webhookKey
  }
}

export function resource(plan: DeploymentPlan, key: string) {
  const found = plan.resources.find((r) => r.key === key)
  if (!found) {
    throw new Error(`The Cloudflare plan is missing ${key}.`)
  }
  return found
}

function array<T>(result: unknown): T[] {
  if (!Array.isArray(result)) {
    throw new Error("Cloudflare returned an incomplete resource list.")
  }
  return result
}

async function activeVersion(command: Command, name: string) {
  const found = array<{ script_name: string }>(
    await command(["workers", "scripts", "search", "--name", name, "--per-page", "100"])
  )
  if (!found.some((worker) => worker.script_name === name)) {
    if (found.length >= 100) {
      throw new Error("The Worker search was incomplete. Check the name and try again.")
    }
    return
  }
  const deployed = (await command(["workers", "deployments", "list", "--worker", name])) as { deployments: unknown }
  const versions = array<{ versions: { version_id: string; percentage: number }[] }>(deployed.deployments)[0]?.versions
  if (versions?.length !== 1 || versions[0]?.percentage !== 100) {
    throw new Error("The Worker has no single active version. Resolve its traffic split first.")
  }
  const id = versions[0].version_id
  const version = (await command(["workers", "versions", "get", id, "--worker", name])) as Version
  const bindings = array<Binding>(version.bindings)
  const marker = bindings.find((binding) => binding.name === metadata)
  return { id, state: marker?.text ? (JSON.parse(marker.text) as State) : undefined, bindings }
}

export async function inspect(plan: DeploymentPlan, account: string, command: Command) {
  const worker = await activeVersion(command, resource(plan, "app").name)
  const state = worker?.state
  const expected = ownership(plan)
  const databaseName = resource(plan, "database").name
  const bucket = plan.resources.find((r) => r.key === "storage")
  const database =
    plan.database.mode === "managed"
      ? array<Database>(await command(["d1", "list", "--name", databaseName])).find((db) => db.name === databaseName)
      : undefined
  const found = bucket ? await command(["r2", "buckets", "list", "--name-contains", bucket.name]) : undefined
  const buckets = found && typeof found === "object" && "buckets" in found ? found.buckets : found
  const hasBucket = !!bucket && array<{ name: string }>(buckets).some((b) => b.name === bucket.name)
  const secret = worker?.bindings.some((b) => b.name === "BETTER_APPS_WEBHOOK_KEY" && b.type === "secret_text")
  const resources = plan.resources.map((item): PlannedResource => {
    const block = (reason: string): PlannedResource => ({ ...item, action: "blocked", reason })
    const mark = (reuse: boolean): PlannedResource => {
      const action = reuse ? "reuse" : "create"
      return {
        ...item,
        action: item.mode === "external" ? "external" : action
      }
    }
    switch (item.key) {
      case "app":
        if (worker && state?.owner !== expected.owner) {
          return block("A different app owns this Worker.")
        }
        if (state?.webhook && !expected.webhook) {
          return block("Keep the webhook key binding to preserve encrypted credentials.")
        }
        if (state?.rooms && !expected.rooms) {
          return block("Keep Collaboration enabled to preserve the deployed Durable Object class.")
        }
        if (state?.bucket && state.bucket !== expected.bucket) {
          return block("Keep the managed bucket name and binding to protect stored files.")
        }
        return mark(!!worker)
      case "database":
        if (state && (state.database === "external") !== (plan.database.mode === "external")) {
          return block("Changing database ownership requires a separate migration.")
        }
        if (
          database &&
          (!database.uuid ||
            state?.database !== database.uuid ||
            !worker?.bindings.some((b) => b.name === "DB" && b.type === "d1" && b.id === database.uuid))
        ) {
          return block("The existing D1 database does not match this Worker's deployment.")
        }
        if (state && !database && plan.database.mode === "managed") {
          return block("The managed database is missing. Restore it before deploying.")
        }
        return mark(!!database)
      case "storage":
        if (item.mode === "external" && !hasBucket) {
          return block("The supplied R2 bucket was not found.")
        }
        if (
          item.mode === "managed" &&
          (hasBucket !== (state?.bucket === item.name) ||
            (hasBucket && !worker?.bindings.some((b) => b.name === "FILES" && b.bucket_name === item.name)))
        ) {
          return block("The R2 bucket does not match the previous deployment.")
        }
        return mark(hasBucket)
      case "webhookKey":
        if (state?.webhook && !secret) {
          return block("Restore the original webhook secret before deploying.")
        }
        return mark(!!secret)

      case "roomKey": {
        const key = worker?.bindings.some((b) => b.name === item.name && b.type === "secret_text")
        if (state?.rooms && !key) {
          return block("Restore the original Collaboration key before deploying.")
        }
        return mark(!!key)
      }
      case "rooms": {
        const bound = worker?.bindings.some(
          (b) => b.name === "COLLABORATION_ROOM" && b.type === "durable_object_namespace"
        )
        if (state?.rooms && !bound) {
          return block("Restore the Collaboration room binding before deploying.")
        }
        return mark(!!bound)
      }
      case "token":
        if (!process.env.CLOUDFLARE_API_TOKEN) {
          return block("Set CLOUDFLARE_API_TOKEN for the SaaS zone.")
        }
        return mark(true)
      case "hostnames":
        if (!process.env.CLOUDFLARE_ZONE || !process.env.CLOUDFLARE_ZONE_ID || !process.env.CLOUDFLARE_CNAME_TARGET) {
          return block("Set CLOUDFLARE_ZONE, CLOUDFLARE_ZONE_ID and CLOUDFLARE_CNAME_TARGET before deploying.")
        }
        return mark(true)
      default:
        return mark(!!worker)
    }
  })
  return { plan: { ...plan, account, resources }, databaseId: database?.uuid, versionId: worker?.id }
}
