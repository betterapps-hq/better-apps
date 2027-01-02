import { createHash } from "node:crypto"
import type { PlannedResource } from "./deployment.js"

export type { PlannedResource } from "./deployment.js"

/** Collect a provider's plan. Include every part of the deployment scope that distinguishes physical resources. */
export function deploymentResources(
  { project, environment }: { project: string; environment: string },
  ...scope: [provider: string, ...locations: string[]]
) {
  const resources: PlannedResource[] = []
  function add(key: string, service: string, name: string, purpose: string, mode: PlannedResource["mode"] = "managed") {
    resources.push({ key, service, name, purpose, mode })
  }
  // Hash the original components. Shortening the readable stem must never shorten the suffix.
  function name(role: string, max = 63, compact = false) {
    const suffix = createHash("sha256")
      .update(JSON.stringify([...scope, project, environment, role]))
      .digest("hex")
      .slice(0, 10)
    const join = compact ? "" : "-"
    const stem = [project, environment].join(join)
    const end = join + role + join + suffix
    if (max <= end.length) {
      throw new Error("Choose a shorter resource role or increase the name length.")
    }
    return (compact ? stem.replaceAll("-", "") : stem).slice(0, max - end.length).replace(/-$/, "") + end
  }
  function externalDatabase() {
    add(
      "database",
      "Database",
      "app adapter",
      "Use a shared database managed by the app. Apply its migrations separately.",
      "external"
    )
  }
  return { resources, add, name, externalDatabase }
}
