// Made-up records for the examples of domains' events, which share them.
import type { DomainSummary } from "./events.js"

export const exampleOrgId = "org_example"

export const exampleRenewalError =
  "The certificate couldn't be renewed. We asked for it again, and the current one works until it expires."

export const exampleDomain: DomainSummary = {
  id: "domain_example",
  orgId: exampleOrgId,
  hostname: "links.example.com",
  kind: "custom",
  status: "active",
  primary: true,
  error: null
}
