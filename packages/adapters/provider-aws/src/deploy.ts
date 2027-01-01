import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { isDeepStrictEqual, promisify } from "node:util"
import type { DeploymentPlan, DeploymentRequest } from "better-apps"
import { awsCli, cloudFrontPrefix, docker, type AwsCommand } from "./command.js"
import { inspectAws, names, output } from "./inspect.js"
import type { AwsOptions } from "./plan.js"
import { network, release, taskSpec } from "./release.js"
import { migrate, update } from "./stack.js"
import { foundation } from "./template.js"

async function packageApp({ plan, configPath, migrations }: DeploymentRequest, work: string, context: string) {
  const review = join(work, "plan.json")
  await writeFile(review, JSON.stringify(plan))
  const builder = fileURLToPath(import.meta.resolve("@better-apps/provider-node/package"))
  await promisify(execFile)(
    process.execPath,
    [builder, configPath, review, context, ...(migrations ? [migrations] : [])],
    { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }
  )
}

export async function waitForSite(origin: string, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) {
      await delay(5000)
    }
    const health = await fetch(origin + "/healthz", { redirect: "error", signal: AbortSignal.timeout(8000) }).catch(
      () => undefined
    )
    if (health?.ok && (await health.text()).trim() === "OK") {
      return
    }
  }
  throw new Error(
    "CloudFront has not returned a healthy response at " + origin + "/healthz. Check the service logs and origin."
  )
}

interface Tools {
  command: AwsCommand
  build: typeof packageApp
  docker: typeof docker
  check: typeof waitForSite
}
export function deployment(
  { region, accountId, backupRetentionDays }: AwsOptions,
  tools: Tools = { command: awsCli(region), build: packageApp, docker, check: waitForSite }
) {
  const { command } = tools
  const reviews = new WeakMap<DeploymentPlan, { plan: DeploymentPlan; revision: string }>()
  return {
    async inspect(target: DeploymentPlan) {
      const { plan, revision } = await inspectAws(target, accountId, command)
      reviews.set(plan, { plan: structuredClone(plan), revision })
      return plan
    },
    async apply(request: DeploymentRequest) {
      const { plan, migrations } = request
      const review = reviews.get(plan)
      reviews.delete(plan)
      if (
        !review ||
        !isDeepStrictEqual(review.plan, plan) ||
        plan.resources.some((r) => r.action === "blocked") ||
        plan.region !== region
      ) {
        throw new Error("Review a fresh, unblocked AWS plan before deploying.")
      }
      if (plan.database.mode === "managed" ? !migrations : migrations !== undefined) {
        throw new Error("Supply reviewed migrations only for a managed database.")
      }
      const originPrefix = await cloudFrontPrefix(command)
      const work = await mkdtemp(join(tmpdir(), "better-apps-aws-"))
      const context = join(work, "image")
      const config = join(work, "docker")
      const n = names(plan)
      const registry = plan.account + ".dkr.ecr." + region + ".amazonaws.com"
      const repository = registry + "/" + n.registry
      const image = repository + ":" + randomUUID()
      try {
        await tools.build(request, work, context)
        await tools.docker(["build", "--platform", "linux/amd64", "--tag", image, "."], context)
        const live = await inspectAws(plan, plan.account, command)
        if (live.revision !== review.revision || !isDeepStrictEqual(live.plan, review.plan)) {
          throw new Error("AWS resources changed after inspection. Review a fresh plan.")
        }
        const stack = await update(
          command,
          plan,
          work,
          n.stack!,
          foundation(plan, originPrefix, backupRetentionDays),
          live.foundation
        )
        if (output(stack, "Repository") !== repository) {
          throw new Error("The registry does not match the reviewed AWS account and region.")
        }
        const password = await command(["ecr", "get-login-password"])
        if (typeof password !== "string" || !password) {
          throw new Error("AWS did not return an ECR login.")
        }
        await mkdir(config, { mode: 0o700 })
        // Docker login can still select the host's credential store with an empty --config directory.
        const auth = Buffer.from("AWS:" + password).toString("base64")
        try {
          await writeFile(join(config, "config.json"), JSON.stringify({ auths: { [registry]: { auth } } }), {
            mode: 0o600,
            flag: "wx"
          })
          await tools.docker(["--config", config, "push", image], work)
        } finally {
          await rm(config, { recursive: true, force: true })
        }
        if (plan.database.mode === "managed") {
          await migrate(command, work, taskSpec(plan, stack, image, true), output(stack, "Cluster"), network(stack))
        }
        await update(command, plan, work, n.release!, release(plan, stack, image), live.release, true)
        const host = output(stack, "Host")
        if (!/^[a-z0-9]+\.cloudfront\.net$/.test(host)) {
          throw new Error("Check the CloudFront hostname in the stack outputs.")
        }
        const origin = "https://" + host
        await tools.check(origin)
        process.stdout.write("App URL  " + origin + "\n")
      } finally {
        await rm(work, { recursive: true, force: true })
      }
    }
  }
}
