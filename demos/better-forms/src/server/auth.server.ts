import * as schema from "@schema"
import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { anonymous, captcha, organization } from "better-auth/plugins"
import { asc, db, eq } from "void/db"
import { env } from "void/env"
import { appUrl } from "./url"

const [minute, day] = [60, 24 * 60 * 60]

/**
 * Accounts for the people who make forms, with their organizations. People who answer one don't need an account. They get
 * a session without one when they add a file, so it's known whose upload it is.
 */
export const auth = betterAuth({
  baseURL: appUrl.origin,
  secret: env.BETTER_AUTH_SECRET ?? localSecret("better-auth"),
  // Someone who answers can get a session on an organization's own domain, and nothing else. Accounts and passwords stay
  // on the app's own address. A proxy that takes HTTPS can hand requests on as HTTP, so the protocol is the app's own.
  trustedOrigins: async (request) => {
    const url = request && new URL(request.url)
    if (!url || url.hostname === appUrl.hostname || !url.pathname.endsWith("/sign-in/anonymous")) {
      return []
    }
    const { linkHosts } = await import("./app.server")
    return (await linkHosts.hosts.resolve({ hostname: url.hostname })) ? [`${appUrl.protocol}//${url.host}`] : []
  },
  database: drizzleAdapter(db, { provider: "sqlite", schema }),
  emailAndPassword: { enabled: true, minPasswordLength: 10 },
  session: { expiresIn: 30 * day },
  rateLimit: {
    // A whole room can share one network, so it can't be much lower.
    customRules: { "/sign-in/anonymous": { window: 10 * minute, max: 60 } }
  },
  plugins: [
    organization({
      invitationExpiresIn: 7 * day,
      // Someone who only answers a form has a session too.
      allowUserToCreateOrganization: (user) => !user.isAnonymous,
      organizationHooks: {
        // Whoever deletes one is its owner by now, whether they asked the app or Better Auth itself.
        beforeDeleteOrganization: async ({ organization: { id: orgId }, user }) => {
          const { eraseOrganization } = await import("./organization.server")
          await eraseOrganization({ userId: user.id, orgId, roles: ["owner"] })
        }
      }
    }),
    ...(env.TURNSTILE_SECRET_KEY
      ? [
          captcha({
            provider: "cloudflare-turnstile",
            secretKey: env.TURNSTILE_SECRET_KEY,
            endpoints: ["/sign-up/email"]
          })
        ]
      : []),
    anonymous({
      onLinkAccount: async ({ anonymousUser, newUser }) => {
        const { api } = (await import("./app.server")).app
        await api.attachments.moveUser({ userId: anonymousUser.user.id, toUserId: newUser.user.id })
      }
    })
  ],
  databaseHooks: {
    session: {
      create: {
        // People start in the first organization they joined.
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
    throw new Error(
      "Set BETTER_AUTH_SECRET, ATTACHMENTS_SECRET and WEBHOOKS_KEY to at least 32 random characters each."
    )
  }
  return `better-forms-${use}-only-for-local-development`
}
