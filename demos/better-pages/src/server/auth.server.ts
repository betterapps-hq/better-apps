import * as schema from "@schema"
import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { anonymous, organization } from "better-auth/plugins"
import { asc, db, eq } from "void/db"
import { sendEmail } from "void/email"
import { env } from "void/env"
import { hosted, usesPostgres } from "../hosting"
import { moveMemberships } from "../spaces/members.server"
import { appUrl } from "./url"
const month = 30 * 24 * 60 * 60

/** Accounts with a password, guests who only gave a name, and the spaces both belong to, as organizations. */
export const auth = betterAuth({
  baseURL: appUrl.origin,
  secret: env.BETTER_AUTH_SECRET ?? localSecret("better-auth"),
  database: drizzleAdapter(db, { provider: usesPostgres ? "pg" : "sqlite", schema }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: hosted,
    // Whoever has the old password may be signed in somewhere.
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      const { ok } = await sendEmail({
        to: { email: user.email, name: user.name },
        subject: "Choose a new password for Better Pages",
        text: `Hi ${user.name},\n\nChoose a new password here:\n${url}\n\nThe link works for an hour. If you didn’t ask for it, you can ignore this email.`
      })
      if (!ok) {
        throw new Error("The email to choose a new password couldn’t be sent.")
      }
    }
  },
  session: { expiresIn: month },
  // Browsers send cookies to every port of a machine, so another app there with Better Auth would replace these.
  advanced: { cookiePrefix: "better-pages" },
  plugins: [
    // The app makes spaces itself, so each one starts with its invite link.
    organization({ allowUserToCreateOrganization: false }),
    anonymous({
      // A guest who makes an account, or signs in to one, stays in the spaces they joined.
      onLinkAccount: async ({ anonymousUser, newUser }) => moveMemberships(anonymousUser.user.id, newUser.user.id)
    })
  ],
  databaseHooks: {
    session: {
      create: {
        // People start in the first space they joined.
        before: async (session) => {
          const [first] = await db
            .select({ id: schema.member.organizationId })
            .from(schema.member)
            .where(eq(schema.member.userId, session.userId))
            .orderBy(asc(schema.member.createdAt))
            .limit(1)
          return { data: { ...session, activeOrganizationId: first?.id ?? null } }
        }
      }
    }
  },
  telemetry: { enabled: false }
})

/** A secret for development, which keeps sessions between restarts. Anywhere else has to set its own. */
export function localSecret(use: string): string {
  if (!import.meta.env.DEV) {
    throw new Error("Set BETTER_AUTH_SECRET and ATTACHMENTS_SECRET to at least 32 random characters each.")
  }
  return `better-pages-${use}-only-for-local-development`
}
