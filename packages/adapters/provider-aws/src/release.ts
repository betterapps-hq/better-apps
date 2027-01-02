import type { DeploymentPlan } from "better-apps"
import { names, output, type Stack } from "./inspect.js"
import { allow, attr, role, template } from "./template.js"

export function taskSpec(plan: DeploymentPlan, stack: Stack, image: string, migrate = false) {
  const n = names(plan)
  const env: Record<string, string> = {
    BETTER_APPS_ORIGIN: "https://" + output(stack, "Host"),
    BETTER_APPS_ENV: plan.environment
  }
  const secrets: Record<string, string> = {}
  if (plan.database.mode === "managed") {
    env.BETTER_APPS_PG_CA = "rds.pem"
    env.BETTER_APPS_PG_HOST = output(stack, "DatabaseHost")
    env.BETTER_APPS_PG_USER = migrate ? "btap_admin" : "btap_runtime"
    secrets.BETTER_APPS_PG_PASSWORD = output(stack, migrate ? "AdminPassword" : "Password")
    if (migrate) {
      secrets.BETTER_APPS_RUNTIME_PASSWORD = output(stack, "Password")
    }
  }
  if (!migrate) {
    if (plan.features.includes("collaboration")) {
      env.BETTER_APPS_ROOM_RELEASE = image
    }
    if (n.webhookKey) {
      secrets.BETTER_APPS_WEBHOOK_KEY = output(stack, "WebhookKey")
    }
    if (n.authKey) {
      env.BETTER_AUTH_URL = env.BETTER_APPS_ORIGIN
      secrets.BETTER_AUTH_SECRET = output(stack, "AuthKey")
    }
    if (n.storage) {
      env.BETTER_APPS_BUCKET = n.storage
    }
    if (n.hostnames) {
      env.BETTER_APPS_DISTRIBUTION = output(stack, "Tenants")
      env.BETTER_APPS_CONNECTION_GROUP = output(stack, "RoutesGroup")
      env.BETTER_APPS_TARGET = output(stack, "RoutingEndpoint")
    }
    if (n.rooms) {
      env.BETTER_APPS_EVENTS = output(stack, "EventsHost")
      env.BETTER_APPS_REALTIME = output(stack, "RealtimeHost")
      env.BETTER_APPS_CACHE = output(stack, "CacheHost")
      env.BETTER_APPS_CACHE_USER = n.cache!
      secrets.BETTER_APPS_CACHE_PASSWORD = output(stack, "CacheKey")
    }
  }
  return {
    family: migrate ? n.migrate : n.app,
    networkMode: "awsvpc",
    requiresCompatibilities: ["FARGATE"],
    cpu: "256",
    memory: "512",
    executionRoleArn: output(stack, migrate ? "Migrator" : "Execution"),
    ...(!migrate ? { taskRoleArn: output(stack, "Identity") } : {}),
    containerDefinitions: [
      {
        name: "app",
        image,
        essential: true,
        command: [migrate ? "migrate" : "serve"],
        ...(migrate ? {} : { portMappings: [{ containerPort: 8080, protocol: "tcp" }] }),
        environment: Object.entries(env).map(([name, value]) => ({ name, value })),
        secrets: Object.entries(secrets).map(([name, valueFrom]) => ({ name, valueFrom })),
        logConfiguration: {
          logDriver: "awslogs",
          options: {
            "awslogs-group": output(stack, "Logs"),
            "awslogs-region": plan.region,
            "awslogs-stream-prefix": migrate ? "migration" : "app"
          }
        }
      }
    ]
  }
}

export function network(stack: Stack) {
  return {
    subnets: [output(stack, "TaskSubnet0"), output(stack, "TaskSubnet1")],
    securityGroups: [output(stack, "TaskGroup")],
    assignPublicIp: "ENABLED"
  }
}

/** Translate the ECS API fields to CloudFormation, leaving log driver option names unchanged. */
function properties(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(properties)
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k[0]!.toUpperCase() + k.slice(1), k === "options" ? v : properties(v)])
    )
  }
  return value
}

export function release(plan: DeploymentPlan, stack: Stack, image: string) {
  const { add, body } = template()
  const n = names(plan)
  const cluster = output(stack, "Cluster")
  const task = add("Task", "ECS::TaskDefinition", properties(taskSpec(plan, stack, image)) as Record<string, unknown>)
  const config = properties(network(stack))
  add("App", "ECS::Service", {
    ServiceName: n.app,
    Cluster: cluster,
    TaskDefinition: task,
    LaunchType: "FARGATE",
    // Omitting DesiredCount preserves the current count on update and starts one task on create.
    ...(plan.features.includes("collaboration") ? {} : { DesiredCount: 1 }),
    DeploymentConfiguration: {
      DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      MinimumHealthyPercent: 100,
      MaximumPercent: 200
    },
    HealthCheckGracePeriodSeconds: 60,
    NetworkConfiguration: { AwsvpcConfiguration: config },
    LoadBalancers: [{ TargetGroupArn: output(stack, "Target"), ContainerName: "app", ContainerPort: 8080 }]
  })
  add(
    "Scheduler",
    "IAM::Role",
    role(n.scheduler!, "scheduler.amazonaws.com", [
      { ...allow(["ecs:RunTask"], task), Condition: { ArnEquals: { "ecs:cluster": cluster } } },
      allow(["iam:PassRole"], [output(stack, "Execution"), output(stack, "Identity")])
    ])
  )
  for (const job of ["events", "sweep"]) {
    if (!n[job]) {
      continue
    }
    add(
      job === "events" ? "Events" : "Sweep",
      "Scheduler::Schedule",
      {
        Name: n[job],
        FlexibleTimeWindow: { Mode: "OFF" },
        ScheduleExpression: job === "events" ? "rate(1 minute)" : "rate(15 minutes)",
        Target: {
          Arn: cluster,
          RoleArn: attr("Scheduler", "Arn"),
          EcsParameters: {
            LaunchType: "FARGATE",
            TaskDefinitionArn: task,
            NetworkConfiguration: { AwsvpcConfiguration: config }
          },
          Input: JSON.stringify({ containerOverrides: [{ name: "app", command: [job] }] })
        }
      },
      { DependsOn: "App" }
    )
  }
  return body
}
