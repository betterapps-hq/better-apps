import { attachments, type StorageAdapter } from "@better-apps/attachments"
import { domainHosts, domains, type HostnameProvider, type LocalHostnames } from "@better-apps/domains"
import { shortLinks } from "@better-apps/short-links"
import type { Actor } from "better-apps"
import { z } from "zod"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { schedulingStandIn, subjectTypes, type SchedulingRecords } from "../scheduling/feature.ts"
import { linkAddress } from "./linkAddress.ts"
import { localDns } from "./localDns.ts"

/** The largest file, in bytes. */
const maxSize = 10 * 1024 * 1024

/** What every organization's own data on a link is: where it's shared. */
const linkNotes = z.object({ sharedOn: z.string().trim().max(60) })

/** What changes between the running app and generating its schema. */
export interface FeatureOptions {
  /** Where the app answers. */
  url: URL
  /** The zone that organizations' free addresses are in, or `null` for none. */
  zone: string | null
  /** Serves organizations' own domains. */
  hostnames: HostnameProvider | LocalHostnames
  storage: StorageAdapter
  /** Signs download addresses. */
  secret: string
  /** What the features ask about event types, classes and bookings. */
  records: SchedulingRecords
}

/** Whether someone runs the organization they're in. */
export const isManager = (actor: Pick<Actor, "roles">) =>
  actor.roles.some((role) => role === "owner" || role === "admin")

/** The app's features, and the hosts its short links open on. */
export function createFeatures({ url, zone, hostnames, storage, secret, records }: FeatureOptions) {
  const local = "dns" in hostnames ? hostnames : null
  const links = linkAddress(url)

  /**
   * Where links open: on `btap.app`, and on an organization's domains once they're ready. On your machine, a domain such
   * as `book.example.com` opens at `book.example.com.booking.localhost`.
   */
  const linkHosts = domainHosts({
    url,
    hostnames: [new URL(links.baseUrl).hostname],
    ...(local ? { localSuffix: url.hostname } : {})
  })
  const { hosts } = linkHosts

  const shared = { url: records.urlOf, canShare: records.canShare, metadata: linkNotes }
  return {
    linkHosts,
    features: [
      schedulingStandIn(records),
      domains({
        ...(zone ? { subdomains: { zone, reserved: ["www", "app", "api", "admin", "mail", "customers"] } } : {}),
        custom: { provider: hostnames },
        ...(local ? { dns: local.dns } : {})
      }),
      ...(local ? [localDns(local)] : []),
      shortLinks({
        subjects: {
          [subjectTypes.eventType]: shared,
          [subjectTypes.class]: shared,
          // The link a guest opens their booking with. Only the app makes one.
          [subjectTypes.booking]: { url: records.urlOf, canShare: () => false }
        },
        ...links,
        hosts,
        source: { param: "via" }
      }),
      attachments({
        storage,
        secret,
        maxSize,
        contentTypes: ["application/pdf", "image/*", "audio/*", "text/plain"],
        subjects: {
          [subjectTypes.class]: { canUpload: records.canEdit, canModerate: records.canEdit },
          [subjectTypes.booking]: { canUpload: records.canAddFiles, canModerate: records.canEdit }
        }
      })
    ] as const
  }
}
