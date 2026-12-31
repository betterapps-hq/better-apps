import { attachments, type StorageAdapter } from "@better-apps/attachments"
import {
  defaultReservedSubdomains,
  domainHosts,
  domains,
  type HostnameProvider,
  type LocalHostnames
} from "@better-apps/domains"
import { cloudflareQueues } from "@better-apps/queue-cloudflare"
import { shortLinks } from "@better-apps/short-links"
import { webhooks } from "@better-apps/webhooks"
import type { SubjectArgs, SubjectRef } from "better-apps"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { daysOfCopies, daysOfTrying, everyForm, webhookNotes } from "../copies/webhookSettings.ts"
import { linkNotes } from "../links/linkNotes.ts"
import { linkAddress } from "./linkAddress.ts"
import { answerFiles, brandType, formType, logoTypes, pictureFiles, responseType } from "./recordTypes.ts"
import { isManager } from "./roles.ts"

/** What links and files ask about forms and answers. */
export interface RecordRules {
  /** The organization something belongs to. */
  orgOf(ref: SubjectRef): Promise<string | null>
  /** Where its page is. */
  urlOf(ref: SubjectRef): Promise<string>
}

/** What changes between the running app and generating its schema. */
export interface FeatureOptions {
  /** Where the app answers. */
  url: URL
  /** The domain Cloudflare serves for the app, with short links and free addresses on it. */
  servedZone?: string | undefined
  /** Serves organizations' own domains. */
  hostnames: HostnameProvider | LocalHostnames
  storage: StorageAdapter
  /** Signs download addresses. */
  secret: string
  webhooks: {
    /** What their secrets are encrypted with. */
    encryptionKey: string
    /** Whether they can go to this computer, so someone can try them in development. */
    allowLocalAddresses?: boolean
  }
  records: RecordRules
}

/** How many webhooks an organization can have. Each form can have some of its own, so it's many more than usual. */
const mostWebhooks = 200

/** The app's features and records, and the hosts its short links open on. */
export function createFeatures({ url, servedZone, hostnames, storage, secret, records, ...options }: FeatureOptions) {
  const local = "dns" in hostnames ? hostnames : null
  const { baseUrl, zone, cookie } = linkAddress(url, servedZone)

  /** Every host the app answers, and whose it is. */
  const linkHosts = domainHosts({
    url,
    hostnames: [new URL(baseUrl).hostname],
    ...(local ? { localSuffix: url.hostname } : {})
  })

  const isMember = async ({ actor, ...ref }: SubjectArgs) =>
    actor.orgId !== null && (await records.orgOf(ref)) === actor.orgId
  const runsIt = async (args: SubjectArgs) => isManager(args.actor) && isMember(args)

  const record = { getOrgId: records.orgOf, canView: isMember }
  return {
    linkHosts,
    // None of them can be read by anyone, since a form's files also have the cover that its team is still trying. The
    // pages people see come with a signed address for each picture on them.
    subjects: { [formType]: record, [responseType]: record, [brandType]: record },
    features: [
      domains({
        subdomains: { zone, reserved: [...defaultReservedSubdomains, "customers", "forms"] },
        custom: { provider: hostnames },
        ...(local ? { dns: local.dns } : {})
      }),
      shortLinks({
        subjects: {
          [formType]: { url: records.urlOf, metadata: linkNotes, canShare: isMember },
          // The private link someone changes their answer with. Only the app's server makes one.
          [responseType]: { url: records.urlOf, canShare: () => false }
        },
        // Every member looks after a form's links. The private link to an answer is only for whoever sent it.
        canManage: ({ actor, subject }) => isManager(actor) || subject?.subjectType === formType,
        baseUrl,
        ...(cookie ? { cookie } : {}),
        // Every link is on `btap.app`, and one that gives access goes on to the organization's domain.
        hosts: { resolve: linkHosts.hosts.resolve },
        source: { param: "via" }
      }),
      attachments({
        storage,
        secret,
        subjects: {
          // The published cover stays while the team tries another.
          [formType]: { ...pictureFiles, contentTypes: ["image/*"], canUpload: isMember, canModerate: isMember },
          [brandType]: { ...pictureFiles, contentTypes: logoTypes, canUpload: runsIt, canModerate: runsIt },
          // People's files join their answer on the server, so nobody adds one later.
          [responseType]: { ...answerFiles, canUpload: () => false }
        }
      }),
      webhooks({
        ...options.webhooks,
        canManage: ({ actor }) => isManager(actor),
        // The other features have events too, but people only choose what happens to their forms.
        isOffered: ({ feature }) => feature === "app",
        metadata: webhookNotes,
        canReceive: ({ destination: { metadata }, event }) =>
          metadata?.form === everyForm ||
          event.subjects.some(({ subjectType, subjectId }) => subjectType === formType && subjectId === metadata?.form),
        queues: [cloudflareQueues()],
        maxPerOrg: mostWebhooks,
        retentionDays: daysOfCopies,
        pauseAfterDays: daysOfTrying
      })
    ] as const
  }
}
