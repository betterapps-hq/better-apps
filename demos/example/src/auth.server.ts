import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { organization } from "better-auth/plugins"
import { defaultAc, memberAc } from "better-auth/plugins/organization/access"
import { asc, count, eq } from "drizzle-orm"
import { appUrl } from "./app-url"
import * as authTables from "./db/auth-schema"
import { db } from "./db/database.server"
import { addSampleMembers } from "./db/seed-members.server"
import { demoPassword, demoUsers } from "./demo-users"
import { accountantRole } from "./roles"

/** Email and password sign-in, with sessions, organizations and their members in the app's SQLite database. */
export const auth = betterAuth({
  baseURL: appUrl.origin,
  // A fixed secret keeps sessions valid across restarts on your machine. Set BETTER_AUTH_SECRET anywhere else.
  secret: process.env.BETTER_AUTH_SECRET ?? "better-apps-example-secret-for-local-use-only",
  database: drizzleAdapter(db, { provider: "sqlite", schema: authTables }),
  emailAndPassword: { enabled: true },
  plugins: [
    organization({
      // What an accountant approves is up to the app. In Better Auth they can do what any member can.
      roles: { [accountantRole]: defaultAc.newRole(memberAc.statements) },
      schema: { organization: { additionalFields: { address: { type: "string", required: false } } } },
      // The app has no way to remove an organization's invoices and what's attached to them.
      disableOrganizationDeletion: true
    })
  ],
  databaseHooks: {
    session: {
      create: {
        // People start in the first organization they joined.
        before: async (session) => {
          const [first] = await db
            .select({ id: authTables.member.organizationId })
            .from(authTables.member)
            .where(eq(authTables.member.userId, session.userId))
            .orderBy(asc(authTables.member.createdAt))
            .limit(1)
          return { data: { ...session, activeOrganizationId: first?.id ?? null } }
        }
      }
    }
  },
  telemetry: { enabled: false }
})

// Signs up the demo people on the first start, so there's someone to sign in as, and puts them in the organizations.
const [existing] = await db.select({ users: count() }).from(authTables.user)
if (!existing?.users) {
  for (const person of demoUsers) {
    await auth.api.signUpEmail({ body: { name: person.name, email: person.email, password: demoPassword } })
  }
  await addSampleMembers()
}
