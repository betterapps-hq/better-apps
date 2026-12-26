/** Facts about a page in the form search engines read. See https://schema.org. */
export type StructuredData = { "@context": "https://schema.org" } & Record<string, unknown>

/** Says who runs the site and what it's called, so search results can show the name and logo. */
export function siteFacts(site: URL, profiles: string[]): StructuredData {
  const publisher = new URL("/#organization", site).href
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": publisher,
        name: "Better Apps",
        url: site.href,
        logo: new URL("/favicon.svg", site).href,
        sameAs: profiles
      },
      { "@type": "WebSite", name: "Better Apps", url: site.href, publisher: { "@id": publisher } }
    ]
  }
}

/** Says where a page sits under the home page. */
export function breadcrumbs(site: URL, page: { name: string; path: string }): StructuredData {
  const trail = [{ name: "Better Apps", path: "/" }, page]
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map(({ name, path }, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: new URL(path, site).href
    }))
  }
}

/** As JSON that's safe inside a script element, where a "<" could otherwise end it early. */
export const toScript = (data: StructuredData) => JSON.stringify(data).replaceAll("<", String.raw`\u003c`)
