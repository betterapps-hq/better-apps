/** The domain that short links and free addresses are on. */
export const sharedDomain = "btap.app"

export interface LinkAddress {
  /** Where short links open. */
  baseUrl: string
  /** What free addresses end in. */
  zone: string
  /** Which hosts get the cookie of a link that gives access. Without a domain, only the one that opened it. */
  cookie?: { domain: string }
}

/**
 * Where short links and free addresses are. Online that's the zone Cloudflare serves for the app, and without one the
 * app's own address opens the links. On your machine `btap.app` is `btap.app.forms.localhost`, under the app's name.
 */
export function linkAddress(appUrl: URL, zone?: string): LinkAddress {
  if (appUrl.hostname.endsWith(".localhost")) {
    const links = new URL(appUrl)
    links.hostname = `${sharedDomain}.${appUrl.hostname}`
    return { baseUrl: links.origin, zone: links.hostname, cookie: { domain: appUrl.hostname } }
  }
  return zone
    ? { baseUrl: `https://${zone}`, zone, cookie: { domain: zone } }
    : { baseUrl: appUrl.origin, zone: sharedDomain }
}
