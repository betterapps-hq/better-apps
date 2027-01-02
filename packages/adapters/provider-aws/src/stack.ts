import { randomUUID } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { DeploymentPlan } from "better-apps"
import type { AwsCommand } from "./command.js"
import { stackFor, tags, type Stack } from "./inspect.js"

type Change = { ResourceChange?: { Action: string; LogicalResourceId: string; Replacement?: string } }
type Summary = { Status: string; StatusReason?: string; Changes: Change[] }

export function review(summary: Summary, service: boolean) {
  if (
    summary.Status === "FAILED" &&
    /didn't contain changes|No updates are to be performed/.test(summary.StatusReason ?? "")
  ) {
    return false
  }
  if (summary.Status !== "CREATE_COMPLETE") {
    throw new Error("AWS could not prepare a change set. Review the CloudFormation events.")
  }
  for (const { ResourceChange: change } of summary.Changes) {
    if (change?.Action === "Add") {
      continue
    }
    if (
      change?.Action === "Modify" &&
      (change.Replacement === "False" || (service && change.LogicalResourceId === "Task"))
    ) {
      continue
    }
    throw new Error(
      `Refusing to remove or replace ${change?.LogicalResourceId ?? "an unknown AWS resource"}. Review the stack manually.`
    )
  }
  return true
}

/** Include the logical resource without copying potentially sensitive service errors into CLI logs. */
export async function waitForStack(command: AwsCommand, name: string, updating: boolean) {
  process.stderr.write(`Waiting for CloudFormation stack ${name}.\n`)
  try {
    await command([
      "cloudformation",
      "wait",
      updating ? "stack-update-complete" : "stack-create-complete",
      "--stack-name",
      name
    ])
  } catch {
    const result = (await command([
      "cloudformation",
      "describe-stack-events",
      "--stack-name",
      name,
      "--max-items",
      "100"
    ]).catch(() => null)) as {
      StackEvents?: { ResourceStatus: string; LogicalResourceId: string; ResourceStatusReason?: string }[]
    } | null
    const failure = result?.StackEvents?.find(
      (event) => event.ResourceStatus.endsWith("_FAILED") && !/cancelled/i.test(event.ResourceStatusReason ?? "")
    )
    const what = failure
      ? `${failure.LogicalResourceId} failed in stack ${name}.`
      : `CloudFormation did not confirm that stack ${name} finished.`
    const hint = /backup retention period/i.test(failure?.ResourceStatusReason ?? "")
      ? " Check backupRetentionDays against the RDS limit for this account."
      : ""
    throw new Error(what + hint + " Review the CloudFormation events before retrying.")
  }
}

/** Execute only the exact reviewed change set. No automatic deletes, imports or stateful replacements. */
export async function update(
  command: AwsCommand,
  plan: DeploymentPlan,
  directory: string,
  name: string,
  body: object,
  previous: Stack | undefined,
  service = false
) {
  const file = join(directory, "change.json")
  const changeType = previous ? "UPDATE" : "CREATE"
  await writeFile(
    file,
    JSON.stringify({
      StackName: previous?.StackId ?? name,
      ChangeSetName: "better-apps-" + randomUUID(),
      ChangeSetType: changeType,
      TemplateBody: JSON.stringify(body),
      Tags: tags(plan),
      Capabilities: ["CAPABILITY_NAMED_IAM"]
    })
  )
  const { Id } = (await command(
    ["cloudformation", "create-change-set", "--cli-input-json", "file://change.json"],
    directory
  )) as { Id: string }
  if (!Id) {
    throw new Error("CloudFormation did not return a change set ID.")
  }
  const args = ["--change-set-name", Id]
  await command(["cloudformation", "wait", "change-set-create-complete", ...args]).catch(() => undefined)
  const summary = (await command(["cloudformation", "describe-change-set", ...args])) as Summary
  let execute = false
  try {
    execute = review(summary, service)
  } finally {
    if (!execute) {
      await command(["cloudformation", "delete-change-set", ...args])
    }
  }
  if (execute) {
    await command(["cloudformation", "execute-change-set", ...args])
    await waitForStack(command, name, !!previous)
  }
  const current = await stackFor(command, name)
  if (!current || !["CREATE_COMPLETE", "UPDATE_COMPLETE"].includes(current.StackStatus)) {
    throw new Error("Wait for the AWS stack to finish before continuing.")
  }
  return current
}

export async function migrate(
  command: AwsCommand,
  directory: string,
  definition: object,
  cluster: string,
  network: object
) {
  await writeFile(join(directory, "migrate.json"), JSON.stringify(definition))
  const registered = (await command(
    ["ecs", "register-task-definition", "--cli-input-json", "file://migrate.json"],
    directory
  )) as { taskDefinition: { taskDefinitionArn: string } }
  const arn = registered.taskDefinition.taskDefinitionArn
  try {
    const args = ["--cluster", cluster]
    const run = (await command([
      "ecs",
      "run-task",
      ...args,
      "--task-definition",
      arn,
      "--launch-type",
      "FARGATE",
      "--network-configuration",
      JSON.stringify({ awsvpcConfiguration: network })
    ])) as { tasks: { taskArn: string }[]; failures?: unknown[] }
    const task = run.tasks[0]?.taskArn
    if (!task || run.failures?.length) {
      throw new Error("ECS could not start the migration. Check subnet capacity and the task execution role.")
    }
    const target = [...args, "--tasks", task]
    await command(["ecs", "wait", "tasks-stopped", ...target])
    const stopped = (await command(["ecs", "describe-tasks", ...target])) as {
      tasks: { containers: { name: string; exitCode: number }[] }[]
    }
    if (stopped.tasks[0]?.containers.find((c) => c.name === "app")?.exitCode !== 0) {
      throw new Error(
        "Database migration failed. Check the migration logs before retrying. The new image was not released."
      )
    }
  } finally {
    await command(["ecs", "deregister-task-definition", "--task-definition", arn]).catch(() => {
      process.stderr.write(`Could not deregister migration task definition ${arn}. Check ECS permissions.\n`)
    })
  }
}
