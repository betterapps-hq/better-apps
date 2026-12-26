import { type FeatureSlug, getFeature } from "./features.ts"
import { featurePage, links } from "./links.ts"

interface NavigationLink {
  label: string
  href: string
  /** Marks something that isn't open yet. */
  soon?: boolean
}

const examples = { label: "Examples", href: links.examples }
const howItWorks = { label: "How it works", href: links.howItWorks }
const docs = { label: "Docs", href: links.docs }

export const mainLinks: NavigationLink[] = [examples, howItWorks, docs]

const toLink = (slug: FeatureSlug): NavigationLink => ({ label: getFeature(slug).name, href: featurePage(slug) })

export const footerColumns: { title: string; links: NavigationLink[] }[] = [
  {
    title: "Features",
    links: (["comments", "approvals", "scheduling", "presence", "short-links", "domains"] as const).map(toLink)
  },
  {
    title: "More features",
    links: (["attachments", "anchors", "mentions", "reactions", "webhooks"] as const).map(toLink)
  },
  { title: "Learn", links: [{ label: "Get started", href: links.getStarted }, howItWorks, examples, docs] },
  {
    title: "Project",
    links: [
      { label: "GitHub", href: links.github },
      { label: "Cloud", href: links.cloud, soon: true },
      { label: "Changelog", href: links.changelog },
      { label: "Contributing", href: links.contributing },
      { label: "License", href: links.license }
    ]
  }
]
