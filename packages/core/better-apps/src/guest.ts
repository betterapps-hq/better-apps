import type { SubjectRef } from "./subjects.js"

/** The cookie that tells guests apart. It holds a secret, never an id anyone else sees. */
const cookieName = "better-apps-guest"

const secretPattern = /^[0-9a-f]{64}$/

const oneYear = 365 * 24 * 60 * 60

/** Where the guest's cookie is sent, and how long it lasts. */
export interface GuestCookieOptions {
  /** The `Domain` attribute, such as `example.com`, so hosts under it share the guest. The request's host by default. */
  domain?: string | undefined
  /** How long the browser keeps it, in seconds. The default is a year. */
  maxAge?: number | undefined
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** The secret in a request's cookie, or `null` without one that `guestCookie` could have written. */
function readSecret(request: Request): string | null {
  for (const pair of request.headers.get("cookie")?.split(";") ?? []) {
    const split = pair.indexOf("=")
    const value = pair.slice(split + 1).trim()
    if (pair.slice(0, split).trim() === cookieName && secretPattern.test(value)) {
      return value
    }
  }
  return null
}

/**
 * The `Set-Cookie` header that gives a visitor an id of their own, so a feature can tell guests apart, such as to let
 * each one edit only their own comments. Send it when someone opens something shared with anyone. A browser that already
 * has one stays the same guest.
 *
 * It's HTTP-only, `Secure` over HTTPS and `SameSite=Lax`. On a host outside `domain`, it's for that host alone, since
 * browsers drop a cookie for a domain that doesn't cover the host that sets it.
 */
export function guestCookie(request: Request, { domain, maxAge = oneYear }: GuestCookieOptions = {}): string {
  const secret = readSecret(request) ?? toHex(crypto.getRandomValues(new Uint8Array(32)))
  const { hostname, protocol } = new URL(request.url)
  const parent = domain?.replace(/^\./, "").toLowerCase()
  const isCovered = parent !== undefined && (hostname === parent || hostname.endsWith(`.${parent}`))
  return [
    `${cookieName}=${secret}`,
    "Path=/",
    ...(isCovered ? [`Domain=${parent}`] : []),
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(protocol === "https:" ? ["Secure"] : [])
  ].join("; ")
}

/**
 * The id a request's guest has on a record, or `null` when the request has no guest's cookie. It's a hash of the cookie's
 * secret and the record, so showing it to others never lets them act as the guest, and it can't be used to follow the
 * guest to another record.
 */
export async function guestId(request: Request, { subjectType, subjectId }: SubjectRef): Promise<string | null> {
  const secret = readSecret(request)
  if (secret === null) {
    return null
  }
  const data = new TextEncoder().encode(JSON.stringify([secret, subjectType, subjectId]))
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", data)).slice(0, 16))
}
