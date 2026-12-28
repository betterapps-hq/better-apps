import { features } from "./features.ts"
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

export const featureLinks: NavigationLink[] = features.map(({ slug, name }) => ({
  label: name,
  href: featurePage(slug)
}))

export const footerColumns: { title: string; links: NavigationLink[] }[] = [
  { title: "Learn", links: [{ label: "Get started", href: links.getStarted }, howItWorks, examples, docs] },
  {
    title: "Project",
    links: [
      { label: "GitHub", href: links.github },
      { label: "Changelog", href: links.changelog },
      { label: "Contributing", href: links.contributing },
      { label: "Cloud", href: links.cloud, soon: true }
    ]
  }
]

/** The other tools that Better Apps makes. Each has a website of its own. */
export const developerTools: { name: string; summary: string; href: string }[] = [
  { name: "Buildkit", summary: "App packages and dev tools", href: links.buildkit },
  { name: "Refracto", summary: "Visual tests for Storybook", href: links.refracto }
]
