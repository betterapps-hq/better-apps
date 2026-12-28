import { attachments, type StorageAdapter } from "@better-apps/attachments"
import {
  defaultReservedSubdomains,
  domainHosts,
  domains,
  type HostnameProvider,
  type LocalHostnames
} from "@better-apps/domains"
import { shortLinks } from "@better-apps/short-links"
import { defineEvent, type SubjectArgs, type SubjectRef } from "better-apps"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { linkNotes } from "../links/linkNotes.ts"
import { linkAddress } from "./linkAddress.ts"
import { answerFiles, brandType, formType, logoTypes, pictureFiles, responseType } from "./recordTypes.ts"
import { isManager } from "./roles.ts"

/** What links and files ask about forms and answers. */
export interface RecordRules {
  /** The organization something belongs to. */
  orgOf(ref: SubjectRef): Promise<string | null>
  /** Whether anyone can see it, such as a form that's been published. */
  isPublic(ref: SubjectRef): Promise<boolean>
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
  records: RecordRules
}

/** What an event says happened to a form. */
export interface FormEvent {
  orgId: string
  formId: string
}

/** What an event says happened to one answer. */
export interface ResponseEvent extends FormEvent {
  responseId: string
}

/** Whose event it is, so a feature that hears every event of an organization gets it too. */
const getOrgId = ({ orgId }: FormEvent) => orgId

/** What the app's own code says happened. */
export const events = {
  "form.published": defineEvent<FormEvent>({ getOrgId }),
  "form.closed": defineEvent<FormEvent>({ getOrgId }),
  "form.deleted": defineEvent<FormEvent & { responseIds: string[] }>({ getOrgId, omit: ["responseIds"] }),
  "response.created": defineEvent<ResponseEvent>({ getOrgId }),
  "response.updated": defineEvent<ResponseEvent>({ getOrgId }),
  "response.deleted": defineEvent<ResponseEvent>({ getOrgId }),
  /** Only for the app itself: answers of a deleted form whose files and private links still have to go. */
  "responses.remaining": defineEvent<{ responseIds: string[] }>()
}

/** The app's features and records, and the hosts its short links open on. */
export function createFeatures({ url, servedZone, hostnames, storage, secret, records }: FeatureOptions) {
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
    subjects: {
      [formType]: { ...record, publicRead: records.isPublic },
      [responseType]: record,
      // People see the logo on every form.
      [brandType]: { ...record, publicRead: true }
    },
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
      })
    ] as const
  }
}
