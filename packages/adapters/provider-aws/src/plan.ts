import type { DeploymentPlan, DeploymentTarget } from "better-apps"
import { deploymentResources } from "better-apps/deployment"

export interface AwsOptions {
  region: string
  /** Include this account in resource names without looking up credentials. */
  accountId?: string
  web?: "tanstack-start"
  /** Days of automated backups for managed PostgreSQL, from 1 to 35. Defaults to 7. */
  backupRetentionDays?: number
  wildcard?: { domain: string; certificateArn: string }
  storage?: { name: string; existing?: never } | { existing: { bucketName: string }; name?: never }
}

// General purpose buckets in the shared S3 namespace.
function bucketName(value: string) {
  if (
    typeof value !== "string" ||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value) ||
    value.includes("..") ||
    /^(?:xn--|sthree-|amzn-s3-demo-|\d+\.\d+\.\d+\.\d+$)/.test(value) ||
    /(?:-s3alias|--ol-s3|\.mrap|--x-s3|--table-s3|-an)$/.test(value)
  ) {
    throw new Error(
      "Choose a valid S3 general purpose bucket name with 3 to 63 lowercase letters, digits, dots or hyphens."
    )
  }
  return value
}

export const defaultRetentionDays = 7

export function planAws(options: AwsOptions, target: DeploymentTarget): DeploymentPlan {
  const { region, accountId, storage } = options
  if (typeof region !== "string" || !/^[a-z]{2,4}(?:-[a-z][a-z0-9]*){1,3}-[1-9]\d?$/.test(region)) {
    throw new Error("Use an AWS region code such as ap-southeast-2.")
  }
  if (accountId !== undefined && (typeof accountId !== "string" || !/^\d{12}$/.test(accountId))) {
    throw new Error("Use the 12 digits of your AWS account ID.")
  }
  const { requirements: needs } = target
  const { resources, add, name, externalDatabase } = deploymentResources(target, "aws", accountId ?? "", region)
  add("stack", "CloudFormation stack", name("stack"), "Group resources for this environment")
  add("release", "CloudFormation stack", name("stack") + "-service", "Roll out the service and scheduled tasks")
  add("network", "Amazon VPC", name("net"), "Isolate app tasks and private services across availability zones")
  add("registry", "Amazon ECR repository", name("images"), "Store release images")
  add("logs", "CloudWatch Logs group", name("logs"), "Collect application and task logs")
  add("execution", "IAM execution role", name("execution"), "Pull images, load secrets and publish logs")
  add("identity", "IAM task role", name("app-role"), "Grant the app access to its services")
  add("cluster", "Amazon ECS cluster", name("cluster"), "Run the app and scheduled tasks on Fargate")
  add("app", "Amazon ECS service on Fargate", name("app"), "Serve application requests")
  // The load balancer can't start with "internal-" and the bucket must avoid reserved S3 prefixes.
  add(
    "origin",
    "Application Load Balancer",
    "ba-" + name("origin", 29),
    "Route traffic from a private CloudFront origin"
  )
  add("edge", "CloudFront distribution", name("edge"), "Serve HTTPS at an AWS-provided hostname")
  if (target.database.mode === "managed") {
    const days = options.backupRetentionDays ?? defaultRetentionDays
    if (!Number.isInteger(days) || days < 1 || days > 35) {
      throw new Error("Choose 1 to 35 days for RDS backup retention.")
    }
    add(
      "postgres",
      "Amazon RDS for PostgreSQL",
      name("pg"),
      `Store application records and queued events privately. Keep backups for ${days} ${days === 1 ? "day" : "days"}.`
    )
    add("database", "PostgreSQL database", "betterapps", "Share tables across enabled features")
    add("password", "Secrets Manager secret", name("db-user"), "Authenticate app connections")
    add("adminPassword", "Secrets Manager secret", name("db-admin"), "Keep migration credentials separate")
    add("migrator", "IAM execution role", name("migration-role"), "Load credentials for migrations only")
    add("migrate", "ECS task on Fargate", name("migrate"), "Apply reviewed SQL before a rollout")
  } else {
    if (options.backupRetentionDays !== undefined) {
      throw new Error("Set backup retention through the external database owner.")
    }
    externalDatabase()
  }
  if (options.web) {
    add("authKey", "Secrets Manager secret", name("auth"), "Sign Better Auth sessions")
  }
  if (needs.webhookKey) {
    add("webhookKey", "Secrets Manager secret", name("webhooks"), "Encrypt webhook credentials")
  }
  add("scheduler", "IAM scheduler role", name("scheduler"), "Start scheduled ECS tasks")
  add("events", "EventBridge Scheduler", name("events"), "Deliver queued events and retries every minute")
  if (needs.sweep) {
    add("sweep", "EventBridge Scheduler", name("sweep"), "Clean up incomplete attachments every 15 minutes")
  }
  if (needs.storage) {
    if (storage?.existing && storage.name !== undefined) {
      throw new Error("Choose either a managed bucket name or an existing S3 bucket.")
    }
    const bucket = storage?.existing ? storage.existing.bucketName : (storage?.name ?? "ba-" + name("files", 60))
    add(
      "storage",
      "Amazon S3 bucket",
      bucketName(bucket),
      "Store private attachments",
      storage?.existing ? "external" : "managed"
    )
  } else if (storage) {
    throw new Error("Remove the S3 override or enable attachments without a storage adapter.")
  }
  if (needs.rooms) {
    add("rooms", "AWS AppSync Events API", name("rooms"), "Deliver live presence updates to room subscribers")
    add(
      "roomNamespace",
      "AppSync channel namespace",
      "presence",
      "Authorize subscriptions and publishing for room channels"
    )
    add("cacheKey", "Secrets Manager secret", name("cache", 32) + "-key", "Authenticate room state updates")
    add(
      "cache",
      "ElastiCache Serverless for Valkey",
      name("cache", 32),
      "Share expiring room memberships and one-time tickets across replicas"
    )
  }
  if (needs.hostnames) {
    add(
      "hostnames",
      "CloudFront multi-tenant distribution",
      name("tenants"),
      "Serve customer domains with distribution tenants"
    )
  }
  if (needs.hostnames) {
    add("certificates", "AWS Certificate Manager", name("tls"), "Issue certificates after domain validation")
  }
  if (needs.subdomains) {
    const wildcard = options.wildcard
    if (wildcard) {
      if (
        !/^(?=.{1,250}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(wildcard.domain) ||
        !/^arn:aws:acm:us-east-1:\d{12}:certificate\/[a-f0-9-]{36}$/.test(wildcard.certificateArn)
      ) {
        throw new Error("Provide the base domain and an ACM certificate ARN in us-east-1.")
      }
      add(
        "wildcardCertificate",
        "ACM certificate",
        wildcard.certificateArn,
        "Serve organization subdomains over HTTPS",
        "external"
      )
    }
    add(
      "wildcard",
      "Wildcard DNS record",
      wildcard ? "*." + wildcard.domain : "subdomain zone",
      "Route organization subdomains to CloudFront",
      "external"
    )
  } else if (options.wildcard) {
    throw new Error("Enable organization subdomains or remove the wildcard certificate.")
  }
  return { ...target, provider: "AWS", region, resources }
}
