import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { count } from "drizzle-orm"
import { appUrl } from "./app-url"
import * as authTables from "./db/auth-schema"
import { db } from "./db/database.server"
import { demoPassword, demoUsers } from "./demo-users"

// Other addresses of the dev server and preview. Better Auth refuses sign-ins sent from any but these and its own.
const origins = [4190, 4191].flatMap((port) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`])

/** Email and password sign-in, with sessions in the app's SQLite database. */
export const auth = betterAuth({
  baseURL: appUrl.origin,
  // A fixed secret keeps sessions valid across restarts on your machine. Set BETTER_AUTH_SECRET anywhere else.
  secret: process.env.BETTER_AUTH_SECRET ?? "better-apps-example-secret-for-local-use-only",
  trustedOrigins: origins,
  database: drizzleAdapter(db, { provider: "sqlite", schema: authTables }),
  emailAndPassword: { enabled: true },
  telemetry: { enabled: false }
})

// Signs up the demo people on the first start, so there's someone to sign in as.
const [existing] = await db.select({ users: count() }).from(authTables.user)
if (!existing?.users) {
  for (const person of demoUsers) {
    await auth.api.signUpEmail({ body: { name: person.name, email: person.email, password: demoPassword } })
  }
}
