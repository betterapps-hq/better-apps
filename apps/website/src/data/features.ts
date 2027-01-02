export type FeatureSlug =
  | "comments"
  | "mentions"
  | "reactions"
  | "attachments"
  | "collaboration"
  | "anchors"
  | "approvals"
  | "scheduling"
  | "short-links"
  | "domains"
  | "webhooks"

export interface Feature {
  slug: FeatureSlug
  name: string
  /** The npm package that adds it. */
  package: string
  color: string
  /** Whether white or ink text is readable on `color`. */
  text: "white" | "ink"
  /** A pale version of `color` for backgrounds. */
  tint: string
  /** What it does, in the fewest words. */
  summary: string
}

const list: Feature[] = [
  {
    slug: "comments",
    name: "Comments",
    package: "@better-apps/comments",
    color: "#2A5BFF",
    text: "white",
    tint: "#E9EFFF",
    summary: "Threads on any record"
  },
  {
    slug: "mentions",
    name: "Mentions",
    package: "@better-apps/mentions",
    color: "#9CCBFF",
    text: "ink",
    tint: "#E3F1FF",
    summary: "Tag anyone who can see it"
  },
  {
    slug: "reactions",
    name: "Reactions",
    package: "@better-apps/reactions",
    color: "#FFCB2E",
    text: "ink",
    tint: "#FFF4CF",
    summary: "One tap to agree"
  },
  {
    slug: "attachments",
    name: "Attachments",
    package: "@better-apps/attachments",
    color: "#B4E34D",
    text: "ink",
    tint: "#F0F9D9",
    summary: "Files, private by default"
  },
  {
    slug: "collaboration",
    name: "Collaboration",
    package: "@better-apps/collaboration",
    color: "#FF9BD0",
    text: "ink",
    tint: "#FFE6F4",
    summary: "Work on the same page together"
  },
  {
    slug: "anchors",
    name: "Anchors",
    package: "@better-apps/anchors",
    color: "#FF5B3A",
    text: "ink",
    tint: "#FFE6E0",
    summary: "Pin things to one exact spot"
  },
  {
    slug: "approvals",
    name: "Approvals",
    package: "@better-apps/approval-workflows",
    color: "#08794E",
    text: "white",
    tint: "#DCEFE7",
    summary: "Sign-offs, in the right order"
  },
  {
    slug: "scheduling",
    name: "Scheduling",
    package: "@better-apps/scheduling",
    color: "#FF9A2E",
    text: "ink",
    tint: "#FFEBD3",
    summary: "Bookings without clashes"
  },
  {
    slug: "short-links",
    name: "Short links",
    package: "@better-apps/short-links",
    color: "#6A35D9",
    text: "white",
    tint: "#EDE5FC",
    summary: "Short addresses with rules"
  },
  {
    slug: "domains",
    name: "Domains",
    package: "@better-apps/domains",
    color: "#17C3B2",
    text: "ink",
    tint: "#DBF6F2",
    summary: "A domain per customer"
  },
  {
    slug: "webhooks",
    name: "Webhooks",
    package: "@better-apps/webhooks",
    color: "#C2126B",
    text: "white",
    tint: "#F9DDEA",
    summary: "Every event, sent anywhere"
  }
]

/** Every feature, in the order the menus list them. */
export const features: readonly Feature[] = list

export function getFeature(slug: FeatureSlug): Feature {
  const feature = list.find((candidate) => candidate.slug === slug)
  if (!feature) {
    throw new Error(`There is no feature called ${slug}`)
  }
  return feature
}

export const installCommand = (feature: Feature) => `pnpm add better-apps ${feature.package}`
