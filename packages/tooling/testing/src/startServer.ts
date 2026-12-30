// Starts the database server that `databaseTests` was asked for, before any test runs. One that runs already stays as it
// is, and it keeps running afterwards for the next time.
import { execFile } from "node:child_process"
import { resolve } from "node:path"
import { promisify } from "node:util"
import { kindVariable } from "./kinds.js"

const compose = resolve(import.meta.dirname, "../../../adapters/database-drizzle/test/compose.yaml")

export default async function startServer({ config }: { config: { env: Partial<Record<string, string>> } }) {
  const service = config.env[kindVariable]
  if (!service) {
    throw new Error("Vitest's settings name no database. Take them from databaseTests.")
  }
  try {
    await promisify(execFile)("docker", ["compose", "-f", compose, "up", "--detach", "--wait", service])
  } catch (error) {
    throw new Error(`Docker couldn't start ${service}. Is Docker running?`, { cause: error })
  }
}
