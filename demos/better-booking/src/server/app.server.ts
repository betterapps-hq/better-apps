import { drizzleAdapter } from "@better-apps/database-drizzle"
import { localHostnames, type Domain } from "@better-apps/domains"
import { cloudflareHostnames } from "@better-apps/hostnames-cloudflare"
import { betterAuthIdentity } from "@better-apps/identity-better-auth"
import { r2Storage } from "@better-apps/storage-r2"
import { createStartBindings } from "@better-apps/tanstack-start"
import { createBetterApps } from "better-apps"
import { waitUntil } from "void"
import { db } from "void/db"
import { env } from "void/env"
import { storage } from "void/storage"
import { auth, localSecret } from "./auth.server"
import { createEventHandlers } from "./eventHandlers"
import { createFeatures } from "./features"
import { publishRecords } from "./localDns"
import { freeSlug, records } from "./records.server"
import { guestLinks, sendGuestEmail } from "./sendGuestEmail.server"
import { appUrl } from "./url"

/** Who requests act for: the person signed in with Better Auth, in their active organization. */
export const identity = betterAuthIdentity(auth)

const { CLOUDFLARE_API_TOKEN: apiToken, CLOUDFLARE_ZONE_ID: zoneId, BOOKING_ZONE: zone } = env
const target = env.BOOKING_CNAME_TARGET ?? (zone && `customers.${zone}`)

/** Custom domains kept in memory, with their own DNS, unless Cloudflare is set up to serve real ones. */
const localDomains =
  apiToken && zoneId && zone && target ? null : localHostnames({ target: target ?? "customers.betterbooking.example" })

/** Whether domains are only pretend, so the sample studio can have some. */
export const hasLocalDomains = localDomains !== null

const hostnames =
  localDomains ?? cloudflareHostnames({ apiToken: apiToken!, zoneId: zoneId!, zone: zone!, target: target! })

const { features, linkHosts } = createFeatures({
  url: appUrl,
  zone: env.BOOKING_SUBDOMAIN_ZONE ?? (localDomains ? appUrl.hostname : null),
  hostnames,
  storage: r2Storage({ bucket: storage }),
  secret: env.ATTACHMENTS_SECRET ?? localSecret("attachments"),
  records,
  readApi: async () => app.api,
  freeSlug
})

const on = createEventHandlers({
  sendEmail: sendGuestEmail,
  closeLinks: guestLinks.close,
  readRooms: async (roomIds) => (await app.api.locations.findRooms({ roomIds })).rooms,
  hostnames,
  readDomains
})

/** The app's features on its D1 database. */
export const app = createBetterApps({
  database: drizzleAdapter(db, { provider: "sqlite" }),
  identity,
  features,
  on
})

// Links and booking pages open on organizations' domains, which the domains feature knows.
linkHosts.connect(app.api.domains)
export { linkHosts }

export const { api, handlers } = createStartBindings(app, { waitUntil: () => waitUntil })

/** An organization's domains, each with the records it needs. */
async function readDomains(orgId: string): Promise<Domain[]> {
  return (await app.api.domains.list({ orgId })).domains
}

/**
 * The local DNS and provider forget everything on restart, so an organization's domains get their records back, and the
 * ready ones are served again. Otherwise their next check would find them new, and take them offline until the one after.
 */
export async function restoreLocalDomains(orgIds: readonly string[]): Promise<void> {
  if (!localDomains) {
    return
  }
  for (const orgId of orgIds) {
    const domains = await readDomains(orgId)
    for (const domain of domains.filter(({ kind }) => kind === "custom")) {
      publishRecords(localDomains, domain)
      if (domain.status === "active") {
        const { id } = await localDomains.create(domain.hostname)
        await localDomains.get(id)
      }
    }
  }
}
