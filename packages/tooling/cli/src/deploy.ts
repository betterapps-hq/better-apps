import type { Deployment, DeploymentPlan } from "better-apps"

export function deploymentOf(app: unknown): Deployment | undefined {
  if (!app || typeof app !== "object" || !("deployment" in app)) {
    return
  }
  const deployment = app.deployment
  if (
    deployment &&
    typeof deployment === "object" &&
    "plan" in deployment &&
    typeof deployment.plan === "function" &&
    "config" in deployment
  ) {
    return deployment as Deployment
  }
}

export function displayPlan(plan: DeploymentPlan, preview = true): string {
  const { provider, region, project, environment, features, resources } = plan
  const lines = [
    `${plan.account ? "Live resource check" : "Offline plan"} for ${project} (${environment})`,
    `${provider} / ${region}`,
    ...(plan.account ? [`Account: ${plan.account}`] : []),
    plan.database.mode === "managed"
      ? `Managed database: ${plan.database.engine} (${plan.database.adapter})`
      : "External database supplied by the app",
    `Features: ${features.join(", ") || "none"}`,
    ""
  ]
  for (const mode of ["managed", "external"] as const) {
    const group = resources.filter((resource) => resource.mode === mode)
    if (!group.length) {
      continue
    }
    lines.push(mode === "managed" ? "Manage or reuse" : "Supplied by the app")
    for (const resource of group) {
      const action = resource.action ? `[${resource.action}] ` : ""
      lines.push(`  ${action}${resource.service}  ${resource.name}`, `    ${resource.reason ?? resource.purpose}`)
    }
    lines.push("")
  }
  if (preview) {
    lines.push(
      plan.account
        ? "No changes made. Check global name availability, permissions and settings before deployment."
        : "No changes made. Availability, ownership and permissions still need a live check."
    )
  }
  return lines.join("\n") + "\n"
}
