import { runNode, migratePostgres, type Workload } from "@better-apps/provider-node"
import type { PlannedDatabase } from "better-apps"
import { managedEngine } from "./databases.js"

export async function migrateAzure(database: PlannedDatabase) {
  managedEngine(database)
  return migratePostgres(database)
}

/** Start the container app or a scheduled job from the same image. */
export async function runAzure(app: Workload, command = process.argv[2] ?? "serve") {
  return runNode(app, command)
}
