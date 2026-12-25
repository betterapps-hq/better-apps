import { domainModel, type DomainRow, type DomainsEventData, type LocalHostnames } from "@better-apps/domains"
import { defineFeature } from "better-apps"

/** A domain whose name starts with this stays pending, to show what waiting for DNS looks like. */
const waitingName = "lessons."

/** What publishing a domain's records needs. */
type DomainRecords = Pick<DomainRow, "hostname" | "records">

/** Adds a domain's records to the local DNS. A waiting domain gets only the first one, which proves whose it is. */
export function publishRecords(hostnames: LocalHostnames, { hostname, records }: DomainRecords): void {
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
export function localDns(hostnames: LocalHostnames) {
  return defineFeature({
    id: "local-dns",
    on: {
      domains: {
        "domain.added": async (event, { db }) => {
          const { domain } = event.data as DomainsEventData["domain.added"]
          const row = await db.findOne<DomainRow>({ model: domainModel, where: [{ field: "id", value: domain.id }] })
          if (row) {
            publishRecords(hostnames, row)
          }
        }
      }
    }
  })
}
