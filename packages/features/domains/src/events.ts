import { defineEvent, type ReceivedEventData } from "better-apps"
import { exampleDomain, exampleOrgId, exampleRenewalError } from "./examples.js"
import type { DomainKind, DomainStatus } from "./schema.js"

/** What domain events carry about a domain, so a subscriber never needs to query back. */
export interface DomainSummary {
  id: string
  /** The organization, or `null` in an app without organizations. */
  orgId: string | null
  hostname: string
  kind: DomainKind
  status: DomainStatus
  primary: boolean
  /**
   * Why it isn't ready, or why a ready one couldn't renew its certificate, in words to show, or `null`. A `failed`
   * domain's says whether time ran out, the provider refused it or another organization has it now.
   */
  error: string | null
}

/** Whose the events about a domain are, and that domain. */
const ofDomain = {
  getOrgId: ({ domain }: { domain: DomainSummary }) => domain.orgId,
  getSubjects: ({ domain }: { domain: DomainSummary | null }) =>
    domain ? [{ subjectType: "domains.domain", subjectId: domain.id }] : []
}

/**
 * The events domains emits. One from a check that ran by itself, or about a domain that another organization's proof
 * took, has no actor and no author. All but domains' own say which organization they're about.
 */
export const domainEvents = {
  "domain.added": defineEvent<{ domain: DomainSummary }>({
    ...ofDomain,
    example: { domain: { ...exampleDomain, status: "pending", primary: false } }
  }),
  /** A custom domain became `active`. */
  "domain.verified": defineEvent<{ domain: DomainSummary }>({ ...ofDomain, example: { domain: exampleDomain } }),
  /** A domain's status changed, such as to `failed` when another organization proved it owns the hostname. */
  "domain.status.changed": defineEvent<{ domain: DomainSummary; from: DomainStatus }>({
    ...ofDomain,
    example: { domain: exampleDomain, from: "pending" }
  }),
  /**
   * An `active` domain couldn't renew its certificate, and `error` says why. It's emitted once, until a renewal works
   * again. The current certificate still serves until it expires, so there's time to fix it.
   */
  "domain.certificate.renewalFailed": defineEvent<{ domain: DomainSummary; error: string }>({
    ...ofDomain,
    example: { domain: { ...exampleDomain, error: exampleRenewalError }, error: exampleRenewalError }
  }),
  /** A domain was removed. */
  "domain.removed": defineEvent<{ domain: DomainSummary }>({ ...ofDomain, example: { domain: exampleDomain } }),
  /** An organization's primary domain changed, or it has none when `domain` is `null`. */
  "domain.primary.changed": defineEvent<{ orgId: string | null; domain: DomainSummary | null }>({
    ...ofDomain,
    getOrgId: ({ orgId }) => orgId,
    example: { orgId: exampleOrgId, domain: exampleDomain }
  }),
  /**
   * Domains' own: a custom domain's next scheduled check, which the outbox holds until it's due, delivered by a later
   * `app.deliverEvents()` run.
   */
  "check.scheduled": defineEvent<{ domainId: string; token: string }>()
}

/** The data of each domains event as handlers get it, by type. Dates are ISO text. */
export type DomainsEventData = ReceivedEventData<typeof domainEvents>
