import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { DeploymentPlan, DeploymentRequest } from "better-apps"
import { managedEngine } from "./databases.js"

const additions = {
  storage: ["storage", "container"],
  webhook: ["webhookKey"],
  auth: ["authKey"],
  rooms: ["rooms", "cache"],
  edge: ["frontDoor", "endpoint"]
}

/** Adding features to an existing group must never redeploy the network, database, vault or credentials. */
export function releaseSteps(plan: DeploymentPlan) {
  if (
    plan.provider !== "Azure" ||
    !plan.account ||
    !plan.resources.length ||
    plan.resources.some((r) => !r.action || r.action === "blocked")
  ) {
    throw new Error("Resolve conflicts and refresh the live Azure plan before deploying.")
  }
  if (plan.requirements.subdomains) {
    throw new Error("Azure deployment does not configure wildcard domains.")
  }
  const engine = managedEngine(plan.database)
  const database = plan.resources.find((r) => r.key === "database")
  const migration = plan.resources.find((r) => r.key === "migrate")
  if (database?.mode !== plan.database.mode || (engine ? migration?.mode !== "managed" : migration !== undefined)) {
    throw new Error("The database resources differ from the requested database. Review the plan again.")
  }
  const fresh = new Set(plan.resources.filter((r) => r.action === "create").map((r) => r.key))
  const steps: string[] = []
  if (fresh.has("group")) {
    if (plan.resources.some((r) => r.mode === "managed" && r.action !== "create")) {
      throw new Error("Check the new resource group's ownership.")
    }
    steps.push("bootstrap")
  } else {
    // An external database can leave the first release with no secrets.
    if (!engine && fresh.has("vault") && (fresh.has("authKey") || fresh.has("webhookKey"))) {
      fresh.delete("vault")
      steps.push("vault")
    }
    for (const [step, roles] of Object.entries(additions)) {
      if (!roles.every((r) => fresh.has(r))) {
        continue
      }
      for (const role of roles) {
        fresh.delete(role)
      }
      steps.push(step)
    }
    for (const key of fresh) {
      if (!["app", "migrate", "events", "sweep"].includes(key)) {
        throw new Error(`Inspect the incomplete Azure resources for ${key} before retrying.`)
      }
    }
  }
  return [
    ...steps,
    "publish",
    ...(engine ? ["migrate"] : []),
    "serve",
    ...(plan.requirements.rooms ? ["hub"] : []),
    "schedule"
  ]
}

function run(command: string, args: string[], subscription: string) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      shell: false,
      windowsHide: true,
      env: { ...process.env, AZURE_SUBSCRIPTION_ID: subscription }
    })
    child.once("error", reject)
    child.once("close", (code) => {
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`Deployment stopped. Check the output from ${command} before retrying.`))
      }
    })
  })
}

export async function deployAzure({ plan, configPath, migrations, cliPath }: DeploymentRequest) {
  const steps = releaseSteps(plan)
  if (plan.database.mode === "managed" && !migrations) {
    throw new Error("Provide the directory of reviewed migrations for the managed database.")
  }
  if (plan.database.mode === "external" && migrations !== undefined) {
    throw new Error("Omit --migrations and manage the external database schema separately.")
  }
  const root = join(import.meta.dirname, "../infra")
  const work = await mkdtemp(join(tmpdir(), "better-apps-deploy-"))
  const context = join(work, "image")
  const review = join(work, "review.json")
  try {
    await writeFile(review, JSON.stringify(plan))
    await run(
      process.execPath,
      [
        fileURLToPath(import.meta.resolve("@better-apps/provider-node/package")),
        configPath,
        review,
        context,
        ...(migrations ? [migrations] : [])
      ],
      plan.account!
    )
    await run(
      "pwsh",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-File",
        join(root, "deploy.ps1"),
        "-ReviewedPlan",
        review,
        "-Config",
        configPath,
        "-Cli",
        cliPath,
        "-Context",
        context,
        "-Steps",
        steps.join(",")
      ],
      plan.account!
    )
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
