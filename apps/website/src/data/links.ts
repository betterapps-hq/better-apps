import type { Feature, FeatureSlug } from "./features.ts"

const repository = "https://github.com/betterapps-hq/better-apps"
const file = (path: string) => `${repository}/blob/main/${path}`

export const links = {
  github: repository,
  docs: `${repository}/tree/main/docs`,
  guide: `${file("packages/core/better-apps/README.md")}#usage`,
  changelog: file("packages/core/better-apps/CHANGELOG.md"),
  contributing: file("CONTRIBUTING.md"),
  license: file("LICENSE"),
  getStarted: "/#get-started",
  features: "/#features",
  examples: "/#examples",
  howItWorks: "/#how-it-works",
  cloud: "/cloud/",
  privacy: "/privacy/",
  buildkit: "https://buildkit.gg",
  refracto: "https://refracto.dev"
}

export const featurePage = (slug: FeatureSlug) => `/features/${slug}/`

/** The features whose package is in the repository. The others open the docs index. */
const documented = Object.keys(import.meta.glob("../../../../packages/features/*/README.md"))

export const featureDocs = (feature: Feature) => {
  const path = `packages/features/${feature.package.replace("@better-apps/", "")}/README.md`
  return documented.some((readme) => readme.endsWith(path)) ? file(path) : links.docs
}
