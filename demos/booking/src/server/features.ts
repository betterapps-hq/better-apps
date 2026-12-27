import { attachments, type StorageAdapter } from "@better-apps/attachments"
import {
  defaultReservedSubdomains,
  domainHosts,
  domains,
  type HostnameProvider,
  type LocalHostnames
} from "@better-apps/domains"
import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { shortLinks } from "@better-apps/short-links"
import { defineFeature, type SubjectArgs, type SubjectRef } from "better-apps"
import { z } from "zod"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { fileLimits } from "../files/fileLimits.ts"
import { handoutsType } from "../files/handoutsType.ts"
import { locationType, photoLimits, roomType } from "../locations/photoTypes.ts"
import { guestEmails, type SendGuestEmail } from "./guestEmails.ts"
import { linkAddress } from "./linkAddress.ts"
import { localDns, type ReadDomains } from "./localDns.ts"
import { locations, type ReadApi, type ReadRooms } from "./locations.ts"
import { bookingScheduling, isManager, type FreeSlug } from "./schedulingRules.ts"

/** What every organization's own data on a link is: where it's shared. */
const linkNotes = z.object({ sharedOn: z.string().trim().max(60) })

/** What links and files ask about event types, classes and bookings. Scheduling has the answers. */
export interface RecordRules {
  /** The organization something belongs to. */
  orgOf(ref: SubjectRef): Promise<string | null>
  /** Whether someone hosts it, or runs its organization. */
  canManage(args: SubjectArgs): Promise<boolean>
  /** Whether someone booked it for themselves. */
  isGuest(args: SubjectArgs): Promise<boolean>
  /** Where its page is. */
  urlOf(ref: SubjectRef): Promise<string>
}

/** What changes between the running app and generating its schema. */
export interface FeatureOptions {
  /** Where the app answers. */
  url: URL
  /** The zone that organizations' free addresses are in, or `null` for none. */
  zone: string | null
  /** Serves organizations' own domains. */
  hostnames: HostnameProvider | LocalHostnames
  /** What the local DNS gets its records from. */
  readDomains: ReadDomains
  storage: StorageAdapter
  /** Signs download addresses. */
  secret: string
  records: RecordRules
  /** The features that locations ask. */
  readApi: ReadApi
  /** Where rooms are, for emails about what's in them. */
  readRooms: ReadRooms
  freeSlug: FreeSlug
  sendEmail: SendGuestEmail
}

/** The app's features, and the hosts its short links open on. */
export function createFeatures(options: FeatureOptions) {
  const { url, zone, hostnames, readDomains, storage, secret, records, readApi, readRooms, freeSlug, sendEmail } =
    options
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

  const isInOrganization = async ({ actor, ...ref }: SubjectArgs) =>
    actor.orgId !== null && (await records.orgOf(ref)) === actor.orgId

  /** Whoever runs an organization adds the photos of its places. */
  const canChangePhotos = async (args: SubjectArgs) => isManager(args.actor) && isInOrganization(args)
  const photos = { ...photoLimits, canUpload: canChangePhotos, canModerate: canChangePhotos }

  const page = {
    url: records.urlOf,
    metadata: linkNotes,
    // Anyone in the organization shares its pages. A link that lets people see something private takes someone who runs it.
    canShare: async ({ link, ...args }: SubjectArgs & { link: { grantsView: boolean } }) =>
      (await isInOrganization(args)) && (!link.grantsView || (await records.canManage(args)))
  }
  return {
    linkHosts,
    features: [
      bookingScheduling(freeSlug),
      locations(readApi),
      guestEmails(sendEmail, readApi, readRooms),
      // Anyone can see a public class, and only its people get what the teacher hands out. So that's a record of its own.
      defineFeature({
        id: "handouts",
        subjects: { [handoutsType]: { canView: isInOrganization, getOrgId: records.orgOf } }
      }),
      domains({
        ...(zone ? { subdomains: { zone, reserved: [...defaultReservedSubdomains, "customers"] } } : {}),
        custom: { provider: hostnames },
        ...(local ? { dns: local.dns } : {})
      }),
      ...(local ? [localDns(local, readDomains)] : []),
      shortLinks({
        subjects: {
          [schedulingSubjectTypes.eventType]: page,
          [schedulingSubjectTypes.series]: page,
          // The link a guest opens their booking with. Only the app's server makes one.
          [schedulingSubjectTypes.booking]: { url: records.urlOf, canShare: () => false }
        },
        ...links,
        hosts,
        source: { param: "via" },
        // Everyone else changes only the links they made.
        canManage: ({ actor }) => isManager(actor)
      }),
      attachments({
        storage,
        secret,
        ...fileLimits,
        subjects: {
          [handoutsType]: { canUpload: records.canManage, canModerate: records.canManage },
          [locationType]: photos,
          [roomType]: photos,
          [schedulingSubjectTypes.booking]: {
            canUpload: async (args) => (await records.isGuest(args)) || records.canManage(args),
            canModerate: records.canManage
          }
        }
      })
    ] as const
  }
}
