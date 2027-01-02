import { randomBytes } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { DeploymentPlan, DeploymentRequest } from "better-apps"
import { accountFor, cli, type Command } from "./cli.js"
import type { CloudflareOptions } from "./index.js"
import { inspect, resource } from "./inspect.js"
import { applyMigrations, stageMigrations } from "./migrations.js"
import { bundle, writeConfig } from "./package.js"
import { planCloudflare } from "./plan.js"

export const workerBindings: CloudflareOptions["bindings"] = undefined

export function controls(options: CloudflareOptions, commandFor = cli) {
  const reviews = new WeakMap<
    DeploymentPlan,
    { plan: DeploymentPlan; versionId?: string | undefined; databaseId?: string | undefined }
  >()
  return {
    async inspect(plan: DeploymentPlan) {
      const account = await accountFor(options.accountId, commandFor(options.accountId))
      const snapshot = await inspect(plan, account, commandFor(account))
      reviews.set(snapshot.plan, {
        plan: structuredClone(snapshot.plan),
        versionId: snapshot.versionId,
        databaseId: snapshot.databaseId
      })
      return snapshot.plan
    },
    async apply(request: DeploymentRequest) {
      const { plan } = request
      const reviewed = reviews.get(plan)
      if (
        !reviewed ||
        !isDeepStrictEqual(reviewed.plan, plan) ||
        !plan.account ||
        plan.resources.some((r) => r.action === "blocked")
      ) {
        throw new Error("Review a live Cloudflare plan and resolve conflicts before deploying.")
      }
      const account = await accountFor(options.accountId, commandFor(options.accountId))
      if (account !== plan.account) {
        throw new Error("The selected Cloudflare account changed. Review the plan again.")
      }
      const { project, environment, database, requirements, features } = plan
      const target = planCloudflare(options, { project, environment, database, requirements, features })
      const command = commandFor(account)
      const current = await inspect(target, account, command)
      if (
        !isDeepStrictEqual(current.plan, plan) ||
        current.versionId !== reviewed.versionId ||
        current.databaseId !== reviewed.databaseId
      ) {
        throw new Error("The Cloudflare deployment changed. Review the live plan again.")
      }
      reviews.delete(plan)
      await deploy(request, command, current.databaseId)
    }
  }
}

export async function deploy(
  { configPath, migrations, plan, featureMigrations = [] }: DeploymentRequest,
  command: Command,
  existing?: string
) {
  if (plan.database.mode === "external" && (migrations !== undefined || featureMigrations.length)) {
    throw new Error("Omit --migrations and manage the external database schema separately.")
  }
  const directory = await mkdtemp(join(tmpdir(), "better-apps-worker-"))
  try {
    const managed = plan.database.mode === "managed"
    const files = managed ? await stageMigrations(migrations, directory, featureMigrations) : []
    await bundle(directory, configPath, plan)
    const secrets: Record<string, string> = {}
    if (plan.requirements.rooms && resource(plan, "roomKey").action === "create") {
      secrets.BETTER_APPS_ROOM_KEY = randomBytes(32).toString("hex")
    }
    if (plan.requirements.webhookKey && resource(plan, "webhookKey").action === "create") {
      secrets.BETTER_APPS_WEBHOOK_KEY = randomBytes(32).toString("hex")
    }
    if (plan.requirements.hostnames) {
      secrets.CLOUDFLARE_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN!
    }
    const args = ["deploy", "--prebuilt"]
    if (Object.keys(secrets).length) {
      await writeFile(join(directory, "secrets.json"), JSON.stringify(secrets), { mode: 0o600 })
      args.push("--secrets-file", "secrets.json")
    }
    await writeConfig(directory, plan, managed ? (existing ?? "00000000-0000-0000-0000-000000000000") : undefined)
    await command([...args, "--dry-run"], directory)
    if (managed) {
      let id = existing
      if (!id) {
        const database = resource(plan, "database")
        if (database.action !== "create") {
          throw new Error("The expected D1 binding is missing.")
        }
        const created = (await command(["d1", "create", "--name", database.name])) as { uuid: string }
        id = created.uuid
      }
      if (!id) {
        throw new Error("Cloudflare did not return the D1 database ID.")
      }
      await applyMigrations(command, id, directory, files, featureMigrations)
      await writeConfig(directory, plan, id)
    }
    const bucket = plan.resources.find((r) => r.key === "storage")
    if (bucket?.action === "create") {
      await command(["r2", "buckets", "create", "--name", bucket.name])
    }
    await command(args, directory)
    const name = resource(plan, "app").name
    const worker = (await command(["workers", "get", name])) as { subdomain?: { enabled: boolean; url?: string } }
    const address = worker.subdomain?.url
    if (
      !worker.subdomain?.enabled ||
      !address ||
      !address.startsWith("https://" + name + ".") ||
      !address.endsWith(".workers.dev")
    ) {
      throw new Error(
        "The Worker was uploaded, but Cloudflare did not return a workers.dev URL. Check the subdomain settings."
      )
    }
    process.stdout.write(`Worker URL: ${address}\n`)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
