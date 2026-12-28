// Made-up records for the examples of short links' events, which share them.
import type { LinkClick } from "./events.js"
import type { ShortLink } from "./link.js"

const host = "links.example.com"

export const exampleLink: ShortLink = {
  id: "link_example",
  code: "k3f9",
  shortUrl: `https://${host}/s/k3f9`,
  owner: { type: "org", id: "org_example" },
  orgId: "org_example",
  createdBy: "user_example",
  target: { type: "url", url: "https://example.com/spring-sale" },
  grantsView: false,
  metadata: null,
  for: null,
  signIn: false,
  enabled: true,
  expiresAt: null,
  clicks: 42,
  lastClickedAt: new Date("2027-01-05T09:30:00.000Z"),
  createdAt: new Date("2027-01-04T09:00:00.000Z"),
  updatedAt: new Date("2027-01-04T09:00:00.000Z")
}

export const exampleClick: LinkClick = {
  linkId: exampleLink.id,
  owner: exampleLink.owner,
  orgId: exampleLink.orgId,
  subject: null,
  metadata: null,
  host,
  outcome: "opened",
  forwardedTo: null,
  country: "DE",
  referrer: "https://news.example.com",
  clickedAt: new Date("2027-01-05T09:30:00.000Z"),
  sampleRate: 1
}
