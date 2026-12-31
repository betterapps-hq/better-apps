import * as schema from "@schema"
import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { anonymous, organization } from "better-auth/plugins"
import { asc, db, eq } from "void/db"
import { env } from "void/env"
import { appUrl } from "./url"

const month = 30 * 24 * 60 * 60

/**
 * Accounts for the people who run a studio, with their organizations, and guests who book without one. Guests get a
 * session on the host they book on, so what they booked is there when they come back.
 */
export const auth = betterAuth({
  baseURL: appUrl.origin,
  secret: env.BETTER_AUTH_SECRET ?? localSecret("better-auth"),
  // An organization's own domain can give its guests a session, and nothing else. Accounts and passwords stay on the
  // app's own address. A proxy that takes HTTPS can hand requests on as HTTP, so the protocol is the app's own.
  trustedOrigins: async (request) => {
    const url = request && new URL(request.url)
    if (!url || url.hostname === appUrl.hostname || !url.pathname.endsWith("/sign-in/anonymous")) {
      return []
    }
    const { linkHosts } = await import("./app.server")
    return (await linkHosts.hosts.resolve({ hostname: url.hostname })) ? [`${appUrl.protocol}//${url.host}`] : []
  },
  database: drizzleAdapter(db, { provider: "sqlite", schema }),
  emailAndPassword: { enabled: true },
  session: { expiresIn: month },
  plugins: [
    organization({
      // A guest's session is for what they booked.
      allowUserToCreateOrganization: (user) => !user.isAnonymous,
      // The app has no way to take everything of an organization with it, such as who booked and their files.
      disableOrganizationDeletion: true
    }),
    // Someone who booked as a guest and then makes an account keeps their bookings and files.
    anonymous({
      onLinkAccount: async ({ anonymousUser, newUser }) => {
        const { api } = (await import("./app.server")).app
        const toUserId = newUser.user.id
        await api.attachments.moveUser({ userId: anonymousUser.user.id, toUserId })
        // It moves a page of bookings at a time.
        let isDone = false
        while (!isDone) {
          isDone = (await api.scheduling.moveUser({ fromUserId: anonymousUser.user.id, toUserId })).done
        }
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
    throw new Error("Set BETTER_AUTH_SECRET and ATTACHMENTS_SECRET to at least 32 random characters each.")
  }
  return `better-booking-${use}-only-for-local-development`
}
