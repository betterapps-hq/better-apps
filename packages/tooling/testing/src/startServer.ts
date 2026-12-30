// Starts the database server that `databaseTests` was asked for, before any test runs. One that runs already stays as it
// is, and it keeps running afterwards for the next time.
import { execFile } from "node:child_process"
import { resolve } from "node:path"
import { promisify } from "node:util"
import { kindVariable } from "./kinds.js"

const compose = resolve(import.meta.dirname, "../../../adapters/database-drizzle/test/compose.yaml")

/** What a database's server is called in there, where that isn't its own name. */
const services: Partial<Record<string, string>> = { neon: "postgres" }

export default async function startServer({ config }: { config: { env: Partial<Record<string, string>> } }) {
  const kind = config.env[kindVariable]
  if (!kind) {
    throw new Error("Vitest's settings name no database. Take them from databaseTests.")
  }
  const service = services[kind] ?? kind
  const start = async () =>
    promisify(execFile)("docker", ["compose", "-f", compose, "up", "--detach", "--wait", service])
  // The tests of several packages can start at once, and Docker lets one of them make the server. The others find it
  // when they ask again.
  await start()
    .catch(start)
    .catch(start)
    .catch((error: unknown) => {
      throw new Error(`Docker couldn't start ${service}. Is Docker running?`, { cause: error })
    })
}
