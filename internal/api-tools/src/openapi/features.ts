import { workflows, WorkflowsError, type WorkflowsFeature } from "@better-apps/approval-workflows"
import { attachments, AttachmentsError, type AttachmentsFeature, type StorageAdapter } from "@better-apps/attachments"
import { collaboration, type Host } from "@better-apps/collaboration"
import { comments, CommentsError, type CommentsFeature } from "@better-apps/comments"
import { domains, DomainsError, type DomainsFeature } from "@better-apps/domains"
import { mentions, type MentionsFeature } from "@better-apps/mentions"
import { presence, PresenceError, type PresenceAdapter, type PresenceFeature } from "@better-apps/presence"
import { reactions, ReactionsError, type ReactionsOptions } from "@better-apps/reactions"
import { scheduling, SchedulingError, type SchedulingFeature } from "@better-apps/scheduling"
import { shortLinks, ShortLinksError, type LinkRules, type ShortLinksFeature } from "@better-apps/short-links"
import { webhooks, WebhooksError, type WebhooksFeature } from "@better-apps/webhooks"
import { BetterAppsError } from "better-apps"

/** What a feature needs from the app, which writing its spec never calls. */
const unused = async (): Promise<never> => {
  throw new Error("Only the feature's types and addresses are read.")
}
const rooms: PresenceAdapter = {
  createRooms: () => ({ join: unused, list: unused, disconnect: unused, open: unused })
}

/**
 * The features with a spec, by package, each with the error it throws, which knows its codes and their statuses. Each is
 * made with the least it needs. Its type leaves the app's choices open, such as `SchedulingFeature`, so the spec shows
 * what any app can have.
 */
export const features = {
  "@better-apps/approval-workflows": {
    feature: workflows({
      flows: { flow: { name: "Flow", steps: [{ key: "step", requires: [{ starter: true }] }] } },
      subjects: { record: { flows: ["flow"] } }
    }) as WorkflowsFeature,
    error: WorkflowsError
  },
  "@better-apps/attachments": {
    feature: attachments({ storage: {} as StorageAdapter, subjects: { record: {} } }) as AttachmentsFeature,
    error: AttachmentsError
  },
  "@better-apps/collaboration": {
    feature: collaboration({ host: {} as Host, subjects: { record: { presence: true } } }),
    error: BetterAppsError
  },
  "@better-apps/comments": {
    feature: comments({ subjects: { record: { canComment: () => false } } }) as CommentsFeature,
    error: CommentsError
  },
  "@better-apps/domains": {
    feature: domains({ subdomains: { zone: "example.com" } }) as DomainsFeature,
    error: DomainsError
  },
  "@better-apps/mentions": { feature: mentions({ sources: [] }) as MentionsFeature, error: BetterAppsError },
  "@better-apps/presence": {
    feature: presence({ adapter: rooms, subjects: { record: {} } }) as PresenceFeature,
    error: PresenceError
  },
  "@better-apps/reactions": {
    feature: reactions<ReactionsOptions>({ subjects: { record: {} } }),
    error: ReactionsError
  },
  "@better-apps/scheduling": { feature: scheduling() as SchedulingFeature, error: SchedulingError },
  "@better-apps/short-links": {
    feature: shortLinks({}) as ShortLinksFeature<{ subjects: Record<string, LinkRules> }>,
    error: ShortLinksError
  },
  "@better-apps/webhooks": {
    feature: webhooks({ encryptionKey: "nothing is ever stored with this key" }) as WebhooksFeature,
    error: WebhooksError
  }
}

/** Packages next to the features that answer no requests. */
export const withoutCalls = ["@better-apps/anchors"]
