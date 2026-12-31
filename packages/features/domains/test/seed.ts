import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import type { DomainRow } from "../src/schema.js"

export function seedDomains(random: SeedContext, orgId: string, createdBy: string): DomainRow[] {
  const hostname = orgId + ".example.test"
  const createdAt = new Date(Date.UTC(2024, 11, 1))
  return [
    {
      id: random.id(),
      orgId,
      hostname,
      slot: 0,
      kindSlot: 0,
      claimedHostname: hostname,
      ownershipToken: null,
      kind: "subdomain",
      status: "active",
      certificate: "active",
      records: null,
      providerId: null,
      releasingAt: null,
      primaryOf: orgId,
      error: null,
      attempts: 0,
      checkToken: null,
      checkingSince: null,
      nextCheckAt: null,
      lastCheckedAt: createdAt,
      verifiedAt: createdAt,
      createdAt,
      createdBy
    }
  ]
}
