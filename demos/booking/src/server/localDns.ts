import type { DomainRow, DomainsEventData, LocalHostnames } from "@better-apps/domains"
import { defineFeature, type EventHandlers } from "better-apps"

/** A domain whose name starts with this stays pending, to show what waiting for DNS looks like. */
const waitingName = "lessons."

/** What publishing a domain's records needs. */
type DomainRecords = Pick<DomainRow, "id" | "hostname" | "records">

/** Reads an organization's domains with their records, once the app is made: it takes the local DNS to make it. */
export type ReadDomains = (orgId: string) => Promise<DomainRecords[]>

/** Adds a domain's records to the local DNS. A waiting domain gets only the first one, which proves whose it is. */
export function publishRecords(hostnames: LocalHostnames, { hostname, records }: Omit<DomainRecords, "id">): void {
  for (const { type, name, value, purpose } of records ?? []) {
    if (!hostname.startsWith(waitingName) || purpose === "ownership") {
      hostnames.dns.publish(name, type, value)
    }
  }
}

/**
 * Plays the part of the organization's DNS provider on your machine, where nobody can add a real record: a domain's
 * records appear a moment after it's added, so checking it finds them.
 */
export function localDns(hostnames: LocalHostnames, readDomains: ReadDomains) {
  return defineFeature({
    id: "local-dns",
    on: {
      domains: {
        "domain.added": async ({ data: { domain } }) => {
          // Every domain here is an organization's.
          const added = (await readDomains(domain.orgId!)).find(({ id }) => id === domain.id)
          if (added) {
            publishRecords(hostnames, added)
          }
        }
      } satisfies EventHandlers<DomainsEventData>
    }
  })
}
