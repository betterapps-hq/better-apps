import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { DeploymentPlan } from "better-apps"
import { afterEach, expect, it, vi } from "vite-plus/test"
import type { AwsCommand } from "./command.js"
import { deployment, waitForSite } from "./deploy.js"
import { inspectAws, names, tags, type Stack } from "./inspect.js"
import { planAws } from "./plan.js"
import { release, taskSpec } from "./release.js"
import { review, waitForStack } from "./stack.js"
import { foundation } from "./template.js"

const account = "123456789012"
const region = "ap-southeast-2"
const target = {
  project: "invoices",
  environment: "staging",
  database: { mode: "managed", engine: "postgres", adapter: "kysely" },
  features: ["comments"],
  requirements: {}
} as const
const plan = planAws({ region }, target)
const all = planAws(
  { region, web: "tanstack-start" },
  {
    ...target,
    requirements: {
      storage: ["attachments"],
      rooms: ["collaboration"],
      sweep: ["attachments"],
      webhookKey: ["webhooks"],
      hostnames: ["domains"]
    }
  }
)
const args = { configPath: "app.ts", migrations: "migrations", cliPath: "cli.js" }
function stack(p: DeploymentPlan): Stack {
  const values = {
    ...Object.fromEntries(Object.keys(foundation(p, "pl-abc123").Outputs).map((k) => [k, k])),
    Repository: account + ".dkr.ecr." + region + ".amazonaws.com/" + names(p).registry,
    Host: "abcdef.cloudfront.net"
  }
  return {
    StackId: "arn:stack",
    StackStatus: "CREATE_COMPLETE",
    Tags: tags(p),
    Outputs: Object.entries(values).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue }))
  }
}
function environment(p = plan) {
  const stacks = new Map<string, Stack>()
  const changes = new Map<string, { StackName: string; TemplateBody: string; ChangeSetType: string }>()
  const migrations: unknown[] = []
  const networks: unknown[] = []
  let code = 0
  let changed = ""
  let directory = ""
  const command: AwsCommand = vi.fn<AwsCommand>(async (a, cwd) => {
    switch (a[1]) {
      case "get-caller-identity":
        return { Account: account }
      case "describe-managed-prefix-lists":
        return { PrefixLists: [{ OwnerId: "AWS", AddressFamily: "IPv4", PrefixListId: "pl-abc123" }] }
      case "describe-stacks":
        return stacks.has(a[3]) ? { Stacks: [stacks.get(a[3])] } : null
      case "describe-repositories":
      case "head-bucket":
        return stacks.size ? {} : null
      case "describe-db-instances":
        return { DBInstances: [{ DbiResourceId: "DatabaseId", DBInstanceStatus: "available" }] }
      case "create-change-set": {
        directory = cwd!
        const change = JSON.parse(readFileSync(join(directory, "change.json"), "utf8"))
        changed = change.StackName
        changes.set(changed, change)
        return { Id: "change" }
      }
      case "wait":
      case "deregister-task-definition":
        return {}
      case "describe-change-set":
        return { Status: "CREATE_COMPLETE", Changes: [{ ResourceChange: { Action: "Add" } }] }
      case "execute-change-set":
        stacks.set(changed, { ...stack(p), StackId: changed })
        return {}
      case "get-login-password":
        return "secret"
      case "register-task-definition": {
        const spec = JSON.parse(readFileSync(join(cwd!, "migrate.json"), "utf8"))
        migrations.push(spec)
        return { taskDefinition: { taskDefinitionArn: "migration" } }
      }
      case "run-task":
        networks.push(JSON.parse(a.at(-1)!))
        return { tasks: [{ taskArn: "task" }] }
      case "describe-tasks":
        return { tasks: [{ containers: [{ name: "app", exitCode: code }] }] }
      default:
        throw new Error("Unexpected command " + a[1])
    }
  })
  const configs: unknown[] = []
  const docker = vi.fn<(args: string[], cwd: string) => Promise<void>>(async (args) => {
    if (args[0] === "--config") {
      configs.push(JSON.parse(readFileSync(join(args[1]!, "config.json"), "utf8")))
    }
  })
  const check = vi.fn<(origin: string) => Promise<void>>(async () => undefined)
  const provider = deployment({ region }, { command, docker, build: async () => undefined, check })
  return {
    provider,
    configs,
    migrations,
    networks,
    stacks,
    changes,
    command,
    docker,
    check,
    fail: () => {
      code = 1
    },
    directory: () => directory
  }
}
afterEach(() => vi.unstubAllGlobals())

it("deploys twice, preserving both stacks and running migrations before the new image", async () => {
  const { provider, stacks, changes, docker, check, directory, migrations, networks, configs } = environment(all)
  const first = await provider.inspect(all)
  expect(first.resources.every((r) => r.action === "create")).toBe(true)
  await provider.apply({ ...args, plan: first })
  expect(migrations[0]).not.toHaveProperty("taskRoleArn")
  expect(migrations[0]).toHaveProperty("executionRoleArn", "Migrator")
  expect(networks[0]).toMatchObject({ awsvpcConfiguration: { assignPublicIp: "ENABLED" } })
  expect(stacks.size).toBe(2)
  expect(changes.get(names(all).stack)).toMatchObject({ ChangeSetType: "CREATE" })
  expect(docker.mock.calls[1][0]).toMatchObject(["--config", expect.any(String), "push", expect.any(String)])
  expect(docker.mock.calls[1]).toHaveLength(2)
  expect(configs).toEqual([
    {
      auths: {
        [account + ".dkr.ecr." + region + ".amazonaws.com"]: {
          auth: Buffer.from("AWS:secret").toString("base64")
        }
      }
    }
  ])
  expect(docker.mock.calls[1][0]).not.toContain("secret")
  expect(existsSync(directory())).toBe(false)
  expect(check).toHaveBeenCalledWith("https://abcdef.cloudfront.net")
  const original = changes.get(names(all).release)!.TemplateBody
  const next = await provider.inspect(all)
  expect(next.resources.every((r) => r.action === "reuse")).toBe(true)
  await provider.apply({ ...args, plan: next })
  expect([...changes.values()].map((c) => c.ChangeSetType)).toEqual(["UPDATE", "UPDATE"])
  expect(changes.get(names(all).release)!.TemplateBody).not.toBe(original)
  await expect(provider.apply({ ...args, plan: next })).rejects.toThrow("fresh")
})
it("leaves a failed migration out of the service stack", async () => {
  const { provider, fail, changes, command } = environment()
  fail()
  await expect(provider.apply({ ...args, plan: await provider.inspect(plan) })).rejects.toThrow("migration failed")
  expect([...changes.keys()]).toEqual([names(plan).stack])
  expect(command).toHaveBeenCalledWith(["ecs", "deregister-task-definition", "--task-definition", "migration"])
})
it("checks the account, ownership, review and storage before publishing", async () => {
  const { provider, stacks, command, changes } = environment()
  await expect(inspectAws(plan, "111111111111", command)).rejects.toThrow("account")
  await expect(provider.apply({ ...args, plan })).rejects.toThrow("fresh")
  const fresh = await provider.inspect(plan)
  stacks.set(names(plan).stack, { ...stack(plan), Tags: [] })
  await expect(provider.apply({ ...args, plan: fresh })).rejects.toThrow("changed")
  const blocked = await provider.inspect(plan)
  expect(blocked.resources[0]).toMatchObject({ action: "blocked", reason: expect.stringContaining("owns") })
  await expect(provider.apply({ ...args, plan: blocked })).rejects.toThrow("unblocked")
  stacks.set(names(plan).stack, stack(all))
  expect((await provider.inspect(plan)).resources[0].reason).toContain("storage")
  stacks.clear()
  const old = planAws({ region, storage: { existing: { bucketName: "my-bucket" } } }, all)
  expect((await provider.inspect(old)).resources.find((r) => r.key === "storage")?.action).toBe("blocked")
  expect(changes.size).toBe(0)
})
it("isolates private data, credentials, tasks and scheduled jobs", () => {
  for (const { Value } of tags(all)) {
    expect(Value).toMatch(/^[\w./=+-]{1,256}$/)
  }
  const infra = foundation(all, "pl-abc123").Resources
  expect(infra.Tenants.Properties.DistributionConfig).toMatchObject({
    ConnectionMode: "tenant-only",
    ViewerCertificate: {
      CloudFrontDefaultCertificate: true,
      SslSupportMethod: "sni-only",
      MinimumProtocolVersion: "TLSv1.2_2021"
    }
  })
  expect(infra.LoadBalancerGroup.Properties.SecurityGroupIngress).toEqual([
    { IpProtocol: "tcp", FromPort: 80, ToPort: 80, SourcePrefixListId: "pl-abc123" }
  ])
  expect(JSON.stringify(infra.Identity)).toContain("aws:ResourceTag/BetterAppsDistribution")
  expect(infra.Postgres.Properties).toMatchObject({ PubliclyAccessible: false, StorageEncrypted: true })
  expect(infra.Files.DeletionPolicy).toBe("RetainExceptOnCreate")
  expect(infra.Password.UpdateReplacePolicy).toBe("Retain")
  expect(infra.CollaborationPeers).toBeDefined()
  expect(JSON.stringify(infra.Execution)).not.toContain("AdminPassword")
  const tasks = release(all, stack(all), "image").Resources
  expect(tasks.Sweep.Properties.ScheduleExpression).toBe("rate(15 minutes)")
  expect(tasks.Events.Properties.ScheduleExpression).toBe("rate(1 minute)")
  expect(JSON.stringify(tasks)).not.toContain("AdminPassword")
  expect(JSON.stringify(taskSpec(all, stack(all), "image", true))).not.toContain("BETTER_AUTH_SECRET")
  const external = planAws(
    { region, storage: { existing: { bucketName: "my-bucket" } } },
    { ...all, requirements: { storage: ["attachments"] }, database: { mode: "external" } }
  )
  expect(foundation(external, "pl-abc123").Resources.Files).toBeUndefined()
  expect(foundation(external, "pl-abc123").Resources.Postgres).toBeUndefined()
  expect(JSON.stringify(release(external, stack(external), "image"))).not.toContain("PG_HOST")
})
it("allows task revisions and in-place updates, rejects deletes and infrastructure replacements", () => {
  const change = (Action: string, LogicalResourceId: string, Replacement = "True") =>
    review(
      { Status: "CREATE_COMPLETE", Changes: [{ ResourceChange: { Action, LogicalResourceId, Replacement } }] },
      true
    )
  expect(change("Modify", "Task")).toBe(true)
  expect(change("Modify", "Postgres", "False")).toBe(true)
  expect(() => change("Modify", "Postgres")).toThrow("replace")
  expect(() => change("Remove", "Task")).toThrow("remove")
  expect(
    review({ Status: "FAILED", StatusReason: "The submitted information didn't contain changes.", Changes: [] }, false)
  ).toBe(false)
  expect(() => review({ Status: "FAILED", Changes: [] }, false)).toThrow("prepare")
})
it("requires an issued wildcard certificate and leaves DNS external", async () => {
  const wildcard = {
    domain: "example.org",
    certificateArn: "arn:aws:acm:us-east-1:" + account + ":certificate/00000000-0000-0000-0000-000000000000"
  }
  const { command } = environment()
  const org = { ...target, requirements: { subdomains: ["domains"] } }
  const blocked = await inspectAws(planAws({ region }, org), account, command)
  expect(blocked.plan.resources[0].reason).toContain("wildcard")
  const valid = planAws({ region, wildcard }, org)
  const result = await inspectAws(valid, account, async (a) =>
    a[0] === "acm" ? { Certificate: { Status: "ISSUED", SubjectAlternativeNames: ["*.example.org"] } } : command(a)
  )
  expect(result.plan.resources.find((r) => r.key === "wildcard")?.action).toBe("external")
  expect(foundation(valid, "pl-abc123").Resources.Edge.Properties.DistributionConfig).toMatchObject({
    Aliases: ["*.example.org"]
  })
})
it("reports success only for the app health check", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("OK\n")).mockResolvedValueOnce(new Response("Other site"))
  )
  await waitForSite("https://app.example.org", 1)
  await expect(waitForSite("https://app.example.org", 1)).rejects.toThrow("healthy")
})

it("keeps the RDS retention visible and stable through the deployment", async () => {
  expect(foundation(plan, "pl-abc123").Resources.Postgres.Properties.BackupRetentionPeriod).toBe(7)
  for (const backupRetentionDays of [0, 36, 2.5]) {
    expect(() => planAws({ region, backupRetentionDays }, target)).toThrow("1 to 35")
  }
  expect(() => planAws({ region, backupRetentionDays: 1 }, { ...target, database: { mode: "external" } })).toThrow(
    "external"
  )
  const options = { region, backupRetentionDays: 1 }
  const selected = planAws(options, target)
  expect(selected.resources.find((r) => r.key === "postgres")?.purpose).toContain("for 1 day.")
  const { command, changes, docker, check } = environment(selected)
  const provider = deployment(options, { command, docker, check, build: async () => undefined })
  await provider.apply({ ...args, plan: await provider.inspect(selected) })
  const template = JSON.parse(changes.get(names(selected).stack)!.TemplateBody)
  expect(template.Resources.Postgres.Properties.BackupRetentionPeriod).toBe(1)
})

it("reports the failed resource without echoing raw service errors or cancellation noise", async () => {
  const command = vi
    .fn<AwsCommand>()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({
      StackEvents: [
        {
          LogicalResourceId: "LoadBalancer",
          ResourceStatus: "CREATE_FAILED",
          ResourceStatusReason: "Resource creation cancelled"
        },
        {
          LogicalResourceId: "Postgres",
          ResourceStatus: "CREATE_FAILED",
          ResourceStatusReason: "The specified backup retention period exceeds the maximum. Private error content."
        }
      ]
    })
  const message = await waitForStack(command, "sandbox", false).catch((error: Error) => error.message)
  expect(message).toContain("Postgres failed in stack sandbox")
  expect(message).toContain("backupRetentionDays")
  expect(message).not.toContain("Private error")
  await expect(
    waitForStack(
      async () => {
        throw new Error("Denied")
      },
      "sandbox",
      true
    )
  ).rejects.toThrow("did not confirm")
})

it("keeps the running ECS count and limits encrypted room traffic to app tasks", () => {
  const rooms = planAws(
    { region, web: "tanstack-start" },
    { ...target, features: ["collaboration"], requirements: { rooms: ["collaboration"] } }
  )
  const infra = foundation(rooms, "pl-abc123").Resources
  expect(infra.CollaborationPeers.Properties).toEqual({
    GroupId: { Ref: "TaskGroup" },
    SourceSecurityGroupId: { Ref: "TaskGroup" },
    IpProtocol: "tcp",
    FromPort: 8092,
    ToPort: 8092
  })
  expect(foundation(plan, "pl-abc123").Resources.CollaborationPeers).toBeUndefined()
  const service = release(rooms, stack(rooms), "next-image").Resources.App.Properties
  expect(service).not.toHaveProperty("DesiredCount")
  expect(service.DeploymentConfiguration).toMatchObject({ MinimumHealthyPercent: 100, MaximumPercent: 200 })
  expect(taskSpec(rooms, stack(rooms), "next-image").containerDefinitions[0]!.environment).toContainEqual({
    name: "BETTER_APPS_ROOM_RELEASE",
    value: "next-image"
  })
})
