import { postgres as pg } from "@better-apps/provider-node"
import type { DatabaseCapabilities, PlannedDatabase } from "better-apps"
type Resources = {
  add(key: string, service: string, name: string, purpose: string): void
  name(role: string, max?: number): string
}

const postgres: AzureEngine = {
  ...pg,
  resources({ add, name }: Resources) {
    add("postgres", "PostgreSQL Flexible Server", name("pg"), "Store application records and pending events")
    add("database", "PostgreSQL database", "betterapps", "Share tables across enabled features")
    add("migrator", "Managed identity", name("migrate-id"), "Keep migration credentials separate from the app")
    add("migrate", "Container Apps job", name("migrate", 32), "Apply reviewed SQL before a rollout")
    add(
      "dns",
      "Private DNS zone",
      name("db") + ".postgres.database.azure.com",
      "Resolve the private PostgreSQL endpoint"
    )
  },
  secrets({ add }: Resources) {
    add("password", "Key Vault secret", "postgres-password", "Authenticate database connections")
    add("adminPassword", "Key Vault secret", "postgres-admin", "Authenticate the migration job")
  }
}
type AzureEngine = DatabaseCapabilities["engines"][string] & {
  resources(target: Resources): void
  secrets(target: Resources): void
  migrationFiles(directory: string): Promise<string[]>
  migrate(): Promise<void>
}
const engines: Record<string, AzureEngine> = { postgres }
export const databases: DatabaseCapabilities = { defaultEngine: "postgres", engines }

/** Use the reviewed engine at every stage, including packaging and the isolated migration job. */
export function managedEngine(database: PlannedDatabase) {
  if (database.mode === "external") {
    return
  }
  const engine = engines[database.engine]
  if (
    database.mode !== "managed" ||
    !Object.hasOwn(engines, database.engine) ||
    !engine ||
    !Object.hasOwn(engine.adapters, database.adapter)
  ) {
    throw new Error("Choose a supported Azure database and adapter, then review the plan again.")
  }
  return engine
}
