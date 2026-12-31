// The app as its first start leaves it: Ada, Grace and Alan, the sample invoices, and their conversations and approvals.
// Its server runs in the same place as the pages, on SQLite in memory with the app's own migrations.
import { sql } from "drizzle-orm"
import { app } from "../src/better-apps.server"
import { db } from "../src/db/database.server"
import { findDemoPeople } from "../src/db/demo-people.server"
import { afterStart } from "../src/db/seed-approvals.server"
import { Route as Apps } from "../src/routes/api/apps/$"
import { Route as Auth } from "../src/routes/api/auth/$"
import { Route as Links } from "../src/routes/s/$"
import { connect, settle, setVisitor, signInEveryone } from "./visitor"

const routes = [
  ["/api/auth/", Auth],
  ["/api/apps/", Apps],
  ["/s/", Links]
] as const

type Handler = (route: { request: Request; context: object }) => Promise<Response>

// The app's server answers a request through the route at its address.
connect(async (request) => {
  const { pathname } = new URL(request.url)
  const route = routes.find(([path]) => pathname.startsWith(path))?.[1]
  const handlers = route?.options.server?.handlers as Record<string, Handler> | undefined
  const handler = handlers?.[request.method] ?? handlers?.ANY
  if (!handler) {
    throw new Error(`Nothing answers ${request.method} ${request.url}.`)
  }
  return handler({ request, context: {} })
})

// The reasons for the sample approvals' answers are posted once the app has started.
await Promise.all(afterStart)
await signInEveryone()

/** Everyone's user ids. */
export const ids = (await findDemoPeople())!

const run = (statement: string) => db.run(sql.raw(statement))
const tables = (
  await db.all<[string]>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
).map(([name]) => name)
await run("ATTACH DATABASE ':memory:' AS first_start")
for (const table of tables) {
  await run(`CREATE TABLE first_start."${table}" AS SELECT * FROM main."${table}"`)
}

/** Puts everything back as the first start left it, with nobody looking. */
export async function startAgain(): Promise<void> {
  // A page's last requests can still be on their way when it's gone.
  await settle()
  setVisitor(null)
  await db.batch([
    run("PRAGMA defer_foreign_keys = ON"),
    ...tables.map((table) => run(`DELETE FROM main."${table}"`)),
    ...tables.map((table) => run(`INSERT INTO main."${table}" SELECT * FROM first_start."${table}"`))
  ])
}

export { app, db }
