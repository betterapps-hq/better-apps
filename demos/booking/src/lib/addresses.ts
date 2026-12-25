// Booking pages have an address on the app, `/book/{organization}/…`, and a short one on the organization's own
// domains, where `/…` is the same page.
import type { LocationRewrite } from "@tanstack/react-router"

/** Where the app answers. */
const appUrl = new URL(import.meta.env.VITE_BOOKING_URL ?? "http://booking.localhost:4192")
const appHostname = appUrl.hostname

/**
 * Where a domain opens. On your machine an organization's own domain, such as `book.example.com`, opens at
 * `book.example.com.booking.localhost`.
 */
export function domainAddress({ hostname, kind }: { hostname: string; kind: "subdomain" | "custom" }): string {
  const isLocal = appHostname.endsWith(".localhost")
  const host = isLocal && kind === "custom" ? `${hostname}.${appHostname}` : hostname
  return `${appUrl.protocol}//${host}${appUrl.port ? `:${appUrl.port}` : ""}`
}

/** What every host serves as it is: short links, sign-in and the features' own addresses. */
const isShared = (pathname: string) => /^\/(s|api|_serverFn)(\/|$)/.test(pathname)

const bookingPath = (hostname: string) => `/book/${hostname}`

/** Shows an organization's booking pages at the root of its own domains. */
export const ownDomainRewrite: LocationRewrite = {
  input: ({ url }) => {
    const { hostname, pathname } = url
    if (hostname !== appHostname && !isShared(pathname)) {
      url.pathname = `${bookingPath(hostname)}${pathname === "/" ? "" : pathname}`
    }
    return url
  },
  output: ({ url }) => {
    const prefix = bookingPath(url.hostname)
    if (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) {
      url.pathname = url.pathname.slice(prefix.length) || "/"
    }
    return url
  }
}
