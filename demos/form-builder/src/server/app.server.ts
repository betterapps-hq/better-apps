import { drizzleAdapter } from "@better-apps/database-drizzle"
import { localHostnames } from "@better-apps/domains"
import type { Domain } from "@better-apps/domains/react"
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
import { events } from "./events"
import { createFeatures } from "./features"
import { localDns, publishRecords } from "./localDns"
import { records } from "./records.server"
import { formType, responseType } from "./recordTypes"
import { appUrl } from "./url"

/** Who requests act for: the person signed in with Better Auth, in their active organization. */
export const identity = betterAuthIdentity(auth)

const { CLOUDFLARE_API_TOKEN: apiToken, CLOUDFLARE_ZONE_ID: zoneId, FORMS_ZONE: zone } = env
const target = env.FORMS_CNAME_TARGET ?? `customers.${zone ?? "btap.app"}`

/** Custom domains kept in memory, with their own DNS, unless Cloudflare is set up to serve real ones. */
const localDomains = apiToken && zoneId && zone ? null : localHostnames({ target })

/** Whether domains are only pretend, so the sample café can have some. */
export const hasLocalDomains = localDomains !== null

const { features, subjects, linkHosts } = createFeatures({
  url: appUrl,
  servedZone: zone,
  hostnames: localDomains ?? cloudflareHostnames({ apiToken: apiToken!, zoneId: zoneId!, zone: zone!, target }),
  storage: r2Storage({ bucket: storage }),
  secret: env.ATTACHMENTS_SECRET ?? localSecret("attachments"),
  webhooks: {
    encryptionKey: env.WEBHOOKS_KEY ?? localSecret("webhooks"),
    allowLocalAddresses: import.meta.env.DEV
  },
  records
})

/** The app's features on its D1 database. */
export const app = createBetterApps({
  database: drizzleAdapter(db, { provider: "sqlite" }),
  identity,
  subjects,
  events,
  features,
  on: {
    domains: {
      ...(localDomains ? localDns(localDomains, readDomains) : {}),
      // Someone adds a domain for their forms to be on, so they move to it as soon as it works.
      "domain.verified": async ({ data: { domain } }) => {
        await app.api.domains.setPrimary({ domainId: domain.id, primary: true, orgId: domain.orgId })
      }
    },
    app: {
      "response.deleted": async ({ id, data: { response } }) => {
        // First, since what waits still goes out while the files can't be removed.
        await eraseCopies(responseType, response.id, id)
        await removeRecords(responseType, [response.id])
      },
      "form.deleted": async ({ id, data }, { emit }) => {
        // First here too. Every copy of its answers is about the form as well.
        await eraseCopies(formType, data.form.id, id)
        await removeWebhooks(data.orgId, data.form.id)
        await removeRecords(formType, [data.form.id])
        if (data.responseIds.length > 0) {
          await emit("responses.remaining", { responseIds: data.responseIds })
        }
      },
      "responses.remaining": async ({ data: { responseIds } }, { emit }) => {
        await removeRecords(responseType, responseIds.slice(0, 10))
        const later = responseIds.slice(10)
        if (later.length > 0) {
          // The rest waits for the next run, so one request never does too much.
          await emit("responses.remaining", { responseIds: later }, { later: true })
        }
      }
    }
  }
})

// Links and forms open on organizations' domains, which the domains feature knows.
linkHosts.connect(app.api.domains)
export { linkHosts }

export const { api, handlers } = createStartBindings(app, { waitUntil: () => waitUntil })

type RecordType = typeof formType | typeof responseType

/**
 * Forgets what was sent about a record that was deleted, and doesn't send what still waits. Only the event that says it
 * was deleted stays, since that goes out after this.
 */
async function eraseCopies(subjectType: RecordType, subjectId: string, exceptEventId: string) {
  while (!(await app.api.webhooks.removeSubject({ subjectType, subjectId, exceptEventId })).done) {
    // It takes a part at a time.
  }
}

/** Removes the files and links of records that were deleted. */
async function removeRecords(subjectType: RecordType, subjectIds: readonly string[]) {
  for (const subjectId of subjectIds) {
    let isDone = false
    while (!isDone) {
      isDone = (await app.api.attachments.removeSubject({ subjectType, subjectId })).done
    }
    await app.api.shortLinks.removeSubject({ subjectType, subjectId })
  }
}

/** Removes the webhooks that were only for one form. */
async function removeWebhooks(orgId: string, formId: string) {
  const { webhooks } = app.api
  for (;;) {
    const { destinations } = await webhooks.list({ orgId, metadata: { form: formId } })
    if (destinations.length === 0) {
      return
    }
    for (const { id } of destinations) {
      await webhooks.remove({ destinationId: id })
    }
  }
}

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
    for (const domain of (await readDomains(orgId)).filter(({ kind }) => kind === "custom")) {
      publishRecords(localDomains, domain)
      if (domain.status === "active") {
        const { id } = await localDomains.create(domain.hostname)
        await localDomains.get(id)
      }
    }
  }
}
