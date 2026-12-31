/** The domain short links are shared on until an organization has one of its own. */
const linkDomain = "btap.app"

/**
 * Where short links open, and which hosts get the cookie of one that gives access. On your machine `btap.app` opens at
 * `btap.app.better-invoices.localhost`, under the app's own name, so the app gets the cookie too. Anywhere else, browsers wouldn't
 * send the app a cookie from `btap.app`, so links open on the app's own address.
 */
export function linkAddress(url: URL): { baseUrl: string; cookie?: { domain: string } } {
  if (!url.hostname.endsWith(".localhost")) {
    return { baseUrl: url.origin }
  }
  const links = new URL(url)
  links.hostname = `${linkDomain}.${url.hostname}`
  return { baseUrl: links.origin, cookie: { domain: url.hostname } }
}
