import { createHash } from "node:crypto"
import type { DeploymentPlan, PlannedResource } from "better-apps"
import type { AwsCommand } from "./command.js"

export type Stack = {
  StackId: string
  StackStatus: string
  LastUpdatedTime?: string
  Tags: { Key: string; Value: string }[]
  Outputs?: { OutputKey: string; OutputValue: string }[]
}

export function names(plan: DeploymentPlan) {
  return Object.fromEntries(plan.resources.map((r) => [r.key, r.name])) as Record<string, string>
}

export function tags(plan: DeploymentPlan) {
  const owned = plan.resources.filter((r) => r.mode === "managed")
  const roles = owned
    .map((r) => r.key)
    .sort()
    .join("/")
  if (roles.length > 256) {
    throw new Error("The managed resource list exceeds the CloudFormation tag limit.")
  }
  const bucket = plan.resources.find((r) => r.key === "storage")
  return [
    { Key: "BetterAppsOwner", Value: plan.project + "/" + plan.environment },
    { Key: "BetterAppsDatabase", Value: plan.database.mode },
    { Key: "BetterAppsResources", Value: roles },
    { Key: "BetterAppsBucket", Value: bucket ? bucket.mode + "/" + bucket.name : "none" }
  ]
}
export function output(stack: Stack, key: string) {
  const value = stack.Outputs?.find((o) => o.OutputKey === key)?.OutputValue
  if (!value) {
    throw new Error(`The AWS stack is missing the ${key} output.`)
  }
  return value
}
export async function stackFor(command: AwsCommand, name: string) {
  const result = (await command(["cloudformation", "describe-stacks", "--stack-name", name])) as {
    Stacks: Stack[]
  } | null
  if (result === null) {
    return
  }
  if (!result.Stacks?.[0]?.StackId) {
    throw new Error("CloudFormation returned an incomplete stack description.")
  }
  return result.Stacks[0]
}
function previous(stack: Stack, key: string) {
  return stack.Tags?.find((t) => t.Key === key)?.Value
}
function conflict(stack: Stack, plan: DeploymentPlan) {
  if (!["CREATE_COMPLETE", "UPDATE_COMPLETE", "UPDATE_ROLLBACK_COMPLETE"].includes(stack.StackStatus)) {
    return "Wait for a stable CloudFormation stack or recover the failed deployment."
  }
  if (previous(stack, "BetterAppsOwner") !== plan.project + "/" + plan.environment) {
    return "Another app owns this CloudFormation stack."
  }
  if (previous(stack, "BetterAppsDatabase") !== plan.database.mode) {
    return "Changing database ownership requires a separate migration."
  }
  const bucket = previous(stack, "BetterAppsBucket")
  if (bucket !== "none" && bucket !== tags(plan).find((t) => t.Key === "BetterAppsBucket")!.Value) {
    return "Keep the existing storage configuration to protect uploaded files."
  }
  const roles = previous(stack, "BetterAppsResources")
  const owned = plan.resources.filter((r) => r.mode === "managed").map((r) => r.key)
  if (!roles || roles.split("/").some((key) => !owned.includes(key))) {
    return "This deployment would remove managed resources. Review feature removal separately."
  }
}

export async function inspectAws(plan: DeploymentPlan, expectedAccount: string | undefined, command: AwsCommand) {
  const { Account: account } = (await command(["sts", "get-caller-identity"])) as { Account: string }
  if (!/^\d{12}$/.test(account) || (expectedAccount && account !== expectedAccount)) {
    throw new Error("The active AWS account does not match the deployment. Check your AWS profile.")
  }
  const n = names(plan)
  const foundation = await stackFor(command, n.stack!)
  const release = await stackFor(command, n.release!)
  let reason = foundation ? conflict(foundation, plan) : undefined
  if (release) {
    reason ??= foundation ? conflict(release, plan) : "The foundation stack is missing. Restore it before deploying."
  }
  if (n.wildcardCertificate) {
    if (n.wildcardCertificate.split(":")[4] !== account) {
      throw new Error("Use a wildcard certificate from the deployment account.")
    }
    const { Certificate } = (await command([
      "acm",
      "describe-certificate",
      "--certificate-arn",
      n.wildcardCertificate,
      "--region",
      "us-east-1"
    ])) as { Certificate: { Status: string; SubjectAlternativeNames: string[] } }
    if (Certificate.Status !== "ISSUED" || !Certificate.SubjectAlternativeNames.includes(n.wildcard!)) {
      reason ??= "Choose an issued certificate for this wildcard domain."
    }
  } else if (plan.requirements.subdomains) {
    reason ??= "Supply a validated wildcard certificate and hostname before deploying subdomains."
  }
  const roles = new Set(previousRoles(foundation))
  const conflicts = new Map<string, string>()
  if (!reason) {
    const repository = await command(["ecr", "describe-repositories", "--repository-names", n.registry!])
    if (!!foundation !== (repository !== null)) {
      conflicts.set("registry", "The ECR repository does not match the deployment.")
    }
    const storage = plan.resources.find((r) => r.key === "storage")
    if (storage) {
      const found = await command([
        "s3api",
        "head-bucket",
        "--bucket",
        storage.name,
        "--expected-bucket-owner",
        account
      ])
      if ((storage.mode === "external" || roles.has("storage")) !== (found !== null)) {
        conflicts.set("storage", "The S3 bucket does not match the expected account or deployment.")
      }
    }
    if (foundation && plan.database.mode === "managed") {
      const { DBInstances } = (await command([
        "rds",
        "describe-db-instances",
        "--db-instance-identifier",
        n.postgres!
      ])) as { DBInstances: { DBInstanceStatus: string; DbiResourceId: string }[] }
      if (
        DBInstances[0]?.DBInstanceStatus !== "available" ||
        DBInstances[0]?.DbiResourceId !== output(foundation, "DatabaseId")
      ) {
        conflicts.set("postgres", "Restore the original RDS instance before deploying.")
      }
    }
  }
  const serviceKeys = ["release", "app", "events", "sweep", "scheduler"]
  const resources = plan.resources.map((resource): PlannedResource => {
    const problem = reason ?? conflicts.get(resource.key)
    if (problem) {
      return { ...resource, action: "blocked", reason: problem }
    }
    if (resource.mode === "external") {
      return { ...resource, action: "external" }
    }
    const present = serviceKeys.includes(resource.key)
      ? previousRoles(release).includes(resource.key)
      : roles.has(resource.key)
    return { ...resource, action: present ? "reuse" : "create" }
  })
  const revision = createHash("sha256")
    .update(JSON.stringify([foundation, release]))
    .digest("hex")
  return { plan: { ...plan, account, resources }, revision, foundation, release }
}
function previousRoles(stack?: Stack) {
  return stack ? (previous(stack, "BetterAppsResources")?.split("/") ?? []) : []
}
