import { createHash } from "node:crypto"
import type { FeatureMigration, PlannedResource } from "./deployment.js"

export type { FeatureMigration, PlannedResource } from "./deployment.js"

/** SQL stays in the migration job. Only names, versions and checksums belong in the review. */
export function migrationPreview<Plan extends { database: { mode: "managed" | "external" } }>(
  plan: Plan,
  migrations: readonly FeatureMigration[] = []
): Plan & {
  featureMigrations?: Omit<FeatureMigration, "sql">[]
} {
  if (!migrations.length) {
    return plan
  }
  if (plan.database.mode !== "managed") {
    throw new Error("Manage external database migrations separately.")
  }
  return {
    ...plan,
    featureMigrations: migrations.map(({ feature, version, checksum }) => ({ feature, version, checksum }))
  }
}

/** Both databases use the same version identity. Hex keeps case-sensitive IDs distinct on Windows. */
export function migrationNames(migrations: readonly FeatureMigration[]) {
  const versions = new Map<string, number>()
  return migrations.map(({ feature, version, checksum, sql }) => {
    if (
      version !== (versions.get(feature) ?? 0) + 1 ||
      !feature ||
      !sql.trim() ||
      createHash("sha256").update(sql).digest("hex") !== checksum
    ) {
      throw new Error(`Review the SQL and version order for ${feature}.`)
    }
    versions.set(feature, version)
    return `${String(version).padStart(8, "0")}_${Buffer.from(feature).toString("hex")}_${checksum}.sql`
  })
}

/** Disabled features keep their history. Re-enabling one must supply its entire original prefix. */
export function pendingMigrations(names: readonly string[], applied: readonly string[]) {
  const expected = new Set(names)
  const enabled = new Set(names.map((name) => name.split("_")[1]))
  const seen = new Set<string>()
  for (const name of applied) {
    if (!/^\d{8}_[a-f0-9]+_[a-f0-9]{64}\.sql$/.test(name) || seen.has(name)) {
      throw new Error("Check the feature migration history.")
    }
    const [, id] = name.split("_")
    if (enabled.has(id) && !expected.has(name)) {
      throw new Error(
        `Restore the original migrations for ${Buffer.from(id!, "hex").toString()} and append a new version.`
      )
    }
    seen.add(name)
  }
  const missing = new Set<string>()
  return names.filter((name) => {
    const id = name.split("_")[1]!
    if (!seen.has(name)) {
      missing.add(id)
      return true
    }
    if (missing.has(id)) {
      throw new Error("Check the feature migration history for missing versions.")
    }
    return false
  })
}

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
