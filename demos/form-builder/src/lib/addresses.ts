// A form has an address on the app, `/f/{organization}/{form}`, and a short one on the organization's own domains, where
// `/{form}` is the same page.
import type { LocationRewrite } from "@tanstack/react-router"

/** Where the app answers. */
const appUrl = new URL(import.meta.env.VITE_FORMS_URL ?? "https://forms.localhost")
const appHostname = appUrl.hostname

/** What every host serves as it is: short links and the features' own addresses. */
const isShared = (pathname: string) => /^\/(s|api|_serverFn)(\/|$)/.test(pathname)

const formsPath = (hostname: string) => `/f/${hostname}`

/** Shows an organization's forms at the root of its own domains. */
export const ownDomainRewrite: LocationRewrite = {
  input: ({ url }) => {
    const { hostname, pathname } = url
    if (hostname !== appHostname && !isShared(pathname)) {
      url.pathname = `${formsPath(hostname)}${pathname === "/" ? "" : pathname}`
    }
    return url
  },
  output: ({ url }) => {
    const prefix = formsPath(url.hostname)
    if (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) {
      url.pathname = url.pathname.slice(prefix.length) || "/"
    }
    return url
  }
}

/** The address of one of the app's own pages, from any domain. */
export const homeAddress = (path: string): string => new URL(path, appUrl).href

/** An address as people write it, such as `btap.app/s/cafe-door`, without the parts that only your machine needs. */
export function shownAddress(address: string): string {
  const { host, hostname, pathname } = new URL(address)
  const suffix = `.${appHostname}`
  const isLocal = appHostname.endsWith(".localhost") && hostname.endsWith(suffix)
  return `${isLocal ? hostname.slice(0, -suffix.length) : host}${pathname === "/" ? "" : pathname}`
}

/** A domain as people write it, such as `forms.harbor-repair.example.com`. */
export const shownHost = (hostname: string): string => shownAddress(`${appUrl.protocol}//${hostname}`)
